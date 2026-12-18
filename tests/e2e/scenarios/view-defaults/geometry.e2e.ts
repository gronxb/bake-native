import { readFileSync } from 'node:fs';
import { expect, type Screen, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile } from '../../support/platform.ts';
import { PAGE_SWIPE_MS, pageSwipe, scrollPageUntilVisible } from '../../support/scroll.ts';

// React View and Text with class rules (tests/view-defaults/app): a class that sets a property the
// primitives give a default wins over that default, as a class wins over a browser's defaults,
// and a property no class sets keeps the default. Each View or Text is checked against the same
// class on a div or span on every target (Chromium is the reference): boxes from layout, the
// border from the screen's pixels, aria-hidden from the accessibility tree. The pins' own boxes
// are scenarios/catalog/behavior.e2e.ts ("React View and div pins have the same position within
// their stages"); the computed values are platform/view-defaults.

type Box = { x: number; y: number; width: number; height: number };

const tags = scenarioTags('view-defaults-react');

async function open({ app, device, platform, screen }: Fixtures) {
  await openScenario({ app, device, platform }, 'view-defaults-react');
  await expect(screen.getByTestId('view-stage-label')).toBeVisible();
}

/** Layout units per CSS px, from a stage that is 100 CSS px wide: 1 on the web, iOS and the
 *  desktop hosts (CSS px, points, DIPs), the display density on Android (device pixels). */
async function cssUnit(screen: Screen): Promise<number> {
  return (await screen.getByTestId('view-stage').boundingBox()).width / 100;
}

/** `testid`'s box in CSS px. */
async function box(screen: Screen, testid: string, unit: number): Promise<Box> {
  const b = await screen.getByTestId(testid).boundingBox();
  return { x: b.x / unit, y: b.y / unit, width: b.width / unit, height: b.height / unit };
}

/** The red squares on the screen (the pins' 2px borders), top to bottom, in screenshot pixels:
 *  the bounding box of each connected run of red pixels that is an outline (its middle is not
 *  red), so a filled red shape in the window's own frame, such as the close button of a key
 *  macOS window, is not taken for a pin. */
function redSquares(png: PNG): Box[] {
  const { width, height, data } = png;
  const red = (i: number) => data[i * 4] > 200 && data[i * 4 + 1] < 80 && data[i * 4 + 2] < 80;
  const seen = new Uint8Array(width * height);
  const found: Box[] = [];
  for (let start = 0; start < width * height; start++) {
    if (seen[start] || !red(start)) continue;
    let x0 = width,
      y0 = height,
      x1 = 0,
      y1 = 0,
      count = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % width,
        y = (i - x) / width;
      count++;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (const j of [i - 1, i + 1, i - width, i + width]) {
        if (j >= 0 && j < width * height && !seen[j] && Math.abs((j % width) - x) <= 1 && red(j)) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    const middle = ((y0 + y1) >> 1) * width + ((x0 + x1) >> 1);
    if (count >= 16 && !red(middle)) found.push({ x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 });
  }
  return found.sort((a, b) => a.y - b.y);
}

/** The stage around `square` in the same screenshot: the bounding box of the stage's background
 *  (#f3f4f6, around its "pin" label) that reaches the pixel just left of the square. Measuring a
 *  pin from its stage in one screenshot does not depend on where the screenshot's origin falls on
 *  the window, which can differ by a pixel between captures. */
function stageAround(png: PNG, square: Box): Box {
  const { width, height, data } = png;
  const gray = (i: number) =>
    Math.abs(data[i * 4] - 0xf3) <= 8 && Math.abs(data[i * 4 + 1] - 0xf4) <= 8 && Math.abs(data[i * 4 + 2] - 0xf6) <= 8;
  const start = (square.y + (square.height >> 1)) * width + square.x - 1;
  if (!gray(start)) return { x: NaN, y: NaN, width: NaN, height: NaN };
  const seen = new Uint8Array(width * height);
  let x0 = width,
    y0 = height,
    x1 = 0,
    y1 = 0;
  const stack = [start];
  seen[start] = 1;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % width,
      y = (i - x) / width;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
    for (const j of [i - 1, i + 1, i - width, i + width]) {
      if (j >= 0 && j < width * height && !seen[j] && Math.abs((j % width) - x) <= 1 && gray(j)) {
        seen[j] = 1;
        stack.push(j);
      }
    }
  }
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

// .pin sets position, left, top, size and border, not box-sizing: the View keeps React Native's
// border-box (its 20px include the border), the div the web's content-box (20px + 2 × 2px).
// Each stage is a 100px #f3f4f6 square with a "pin" label at its top left; the drawn borders and
// the stages are found in the same screenshot's pixels. Screenshot pixels per CSS px: the div's border (24px, the reference), which
// lands on whole pixels at an integer scale; on Android the display density, since at a
// fractional density (2.8125) a border snaps to whole device pixels and a drawn edge may be off
// by up to two of them. The screenshot there is at device resolution, as the boxes are.
test(
  'a class on a View wins over its position and border defaults, as on a div',
  { tags: [...tags, 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    const unit = await cssUnit(screen);
    const png = PNG.sync.read(readFileSync(await app.screenshot('view-defaults')));
    const squares = redSquares(png);
    expect(squares.length, 'a red border around each pin: the View and the div').toBe(2);
    const [view, div] = squares;
    const scale = platform === 'android' ? unit : div.width / 24;
    // Android: two device pixels of snapping; elsewhere the rounding to whole CSS px.
    const slack = platform === 'android' ? 2 / scale : 0.5;
    const expectPlaced = (square: Box, label: string, want: Box & { stage: number }) => {
      const stage = stageAround(png, square);
      const got = {
        x: (square.x - stage.x) / scale,
        y: (square.y - stage.y) / scale,
        width: square.width / scale,
        height: square.height / scale,
        stage: stage.width / scale,
      };
      const shown = Object.fromEntries(Object.entries(got).map(([k, v]) => [k, Math.round(v * 100) / 100]));
      const off = (Object.keys(want) as (keyof typeof want)[]).filter((k) => !(Math.abs(got[k] - want[k]) <= slack));
      expect(
        off,
        `${label}: ${JSON.stringify(shown)} vs ${JSON.stringify(want)} (CSS px, ±${slack.toFixed(2)})`,
      ).toEqual([]);
    };
    expectPlaced(div, 'div stage', { x: 10, y: 10, width: 24, height: 24, stage: 100 });
    expectPlaced(view, 'View stage', { x: 10, y: 10, width: 20, height: 20, stage: 100 });
  },
);

test(
  'a class on a View sets its flex direction; without one a View stays a column',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    const unit = await cssUnit(screen);
    // Each 30px cell holds a label at its top left: the labels' offsets are the cells'.
    const step = async (prefix: string) => {
      const [a, b] = [await box(screen, prefix + '-1', unit), await box(screen, prefix + '-2', unit)];
      return { across: Math.round(b.x - a.x), down: Math.round(b.y - a.y) };
    };
    // .row: side by side, 30px + the 4px gap apart, as on the div.
    expect(await step('div-row')).toEqual({ across: 34, down: 0 });
    expect(await step('view-row')).toEqual({ across: 34, down: 0 });
    // No class: the View's column default stacks them.
    expect(await step('view-plain')).toEqual({ across: 0, down: 30 });
  },
);

test(
  'a class on a Text sets its font size and white-space, as on a span',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    const unit = await cssUnit(screen);
    const text = await box(screen, 'text-label', unit);
    const span = await box(screen, 'span-label', unit);
    // .label keeps the text on one 24px line (nowrap) in its 120px box; the Text's default
    // (pre-wrap) would wrap it onto more lines. (A span's box is its font's content area, about a
    // line.)
    for (const b of [text, span]) {
      expect(b.height).toBeGreaterThan(18);
      expect(b.height).toBeLessThan(30);
    }
  },
);

test(
  'a View with aria-hidden takes its subtree out of the accessibility tree',
  { tags: [...tags, 'a11y'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    await expect(screen.getByRole('button', 'Visible action')).toHaveCount(1);
    await expect(screen.getByRole('button', 'Hidden action')).toHaveCount(0);
  },
);

test(
  'pre-line multi-line text does not overlap sibling below, imported Context.Provider and useMemo style render, and forwards fade-out stays invisible across relayout',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    await expect(screen.getByText('ctx-ok')).toBeVisible();
    await expect(screen.getByTestId('strike-sample')).toBeVisible();

    const unit = await cssUnit(screen);
    const title = await box(screen, 'preline-title', unit);
    const after = await box(screen, 'preline-after', unit);
    expect(title.height, `pre-line 2-line title should be >= 36 CSS px, got ${title.height}`).toBeGreaterThanOrEqual(
      36,
    );
    expect(
      after.y,
      `sibling below pre-line title (y=${after.y}) must not overlap title bottom (${title.y + title.height})`,
    ).toBeGreaterThanOrEqual(title.y + title.height - 1);

    await screen.getByRole('button', 'Fade out').tap();
    await new Promise((r) => setTimeout(r, 260));
    await screen.getByRole('button', 'Trigger relayout').tap();
    await expect(screen.getByText('relayout:1')).toBeVisible();

    const png = PNG.sync.read(readFileSync(await app.screenshot('view-defaults-fade-relayout')));
    // Scan only below `preline-after` (which sits above `.fade-row` in the flex column) so filled
    // green OS window chrome — notably macOS's green zoom traffic light in the titlebar — is not
    // mistaken for `#16a34a` pixels from `fade-box`. Because display scale is always >= 1, `after.y`
    // in CSS px stays strictly above `.fade-row` in screenshot pixels on every target and well below
    // any titlebar or status bar.
    const yStart = Math.min(png.height, Math.max(0, Math.floor(after.y)));
    const greenPixels = (() => {
      let count = 0;
      const { width, height, data } = png;
      for (let y = yStart; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          // #16a34a => r=22, g=163, b=74
          if (data[i] < 60 && data[i + 1] > 130 && data[i + 2] < 110) count++;
        }
      }
      return count;
    })();
    expect(greenPixels, 'forwards fade-out box (#16a34a) must stay invisible after relayout').toBeLessThan(10);
  },
);

test(
  'word-break: keep-all keeps CJK words intact under width: min-content',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    const unit = await cssUnit(screen);
    const mobile = isMobile(platform);
    const toggle = screen.getByRole('button', 'Keep-all');
    await scrollPageUntilVisible(screen, mobile, toggle);
    await toggle.tap();
    await scrollPageUntilVisible(screen, mobile, screen.getByTestId('keep-all-end'));
    const normal = await box(screen, 'min-content-normal', unit);
    const keepAll = await box(screen, 'min-content-keep-all', unit);
    // "안녕하세요 세계" at 16px: normal breaks to a single Hangul syllable (~16px wide), while
    // keep-all keeps the full 5-syllable word intact (~5x wider) and wraps at the space into 2 lines.
    expect(normal.width, `min-content normal width should be ~1 syllable, got ${normal.width}`).toBeGreaterThan(8);
    expect(
      keepAll.width,
      `min-content keep-all width (${keepAll.width}) must keep the 5-char Korean word intact vs normal (${normal.width})`,
    ).toBeGreaterThan(normal.width * 3);
    expect(
      keepAll.height,
      `min-content keep-all height (${keepAll.height}) must wrap into 2 lines (~40px), much shorter than normal (${normal.height})`,
    ).toBeLessThan(normal.height * 0.6);
  },
);

test(
  's, strike, and del tags render visible inline text on the same line',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    const unit = await cssUnit(screen);
    const mobile = isMobile(platform);
    const toggle = screen.getByRole('button', 'Line-through');
    await scrollPageUntilVisible(screen, mobile, toggle);
    await toggle.tap();
    await scrollPageUntilVisible(screen, mobile, screen.getByTestId('line-through-end'));

    await expect(screen.getByTestId('tag-s')).toBeVisible();
    await expect(screen.getByTestId('tag-strike')).toBeVisible();
    await expect(screen.getByTestId('tag-del')).toBeVisible();

    const sBox = await box(screen, 'tag-s', unit);
    const strikeBox = await box(screen, 'tag-strike', unit);
    const delBox = await box(screen, 'tag-del', unit);

    for (const [label, b] of [
      ['<s>', sBox],
      ['<strike>', strikeBox],
      ['<del>', delBox],
    ] as const) {
      expect(b.width, `${label} width should be > 10 CSS px, got ${b.width}`).toBeGreaterThan(10);
      expect(b.height, `${label} height should be between 10 and 36 CSS px, got ${b.height}`).toBeGreaterThan(10);
      expect(b.height, `${label} height should be between 10 and 36 CSS px, got ${b.height}`).toBeLessThan(36);
    }

    expect(
      strikeBox.x,
      `<strike> (x=${strikeBox.x}) must sit inline after <s> (right=${sBox.x + sBox.width})`,
    ).toBeGreaterThanOrEqual(sBox.x + sBox.width - 2);
    expect(
      delBox.x,
      `<del> (x=${delBox.x}) must sit inline after <strike> (right=${strikeBox.x + strikeBox.width})`,
    ).toBeGreaterThanOrEqual(strikeBox.x + strikeBox.width - 2);
    expect(
      Math.abs(strikeBox.y - sBox.y),
      `<s> (y=${sBox.y}) and <strike> (y=${strikeBox.y}) must share the same line`,
    ).toBeLessThan(4);
    expect(
      Math.abs(delBox.y - sBox.y),
      `<s> (y=${sBox.y}) and <del> (y=${delBox.y}) must share the same line`,
    ).toBeLessThan(4);
  },
);

test(
  '-webkit-line-clamp clamps text wrapped in single, nested, and sibling spans and updates on dynamic toggle',
  { tags },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    const unit = await cssUnit(screen);
    const mobile = isMobile(platform);
    const openBtn = screen.getByRole('button', 'Line-clamp');
    await scrollPageUntilVisible(screen, mobile, openBtn);
    await openBtn.tap();
    await scrollPageUntilVisible(screen, mobile, screen.getByTestId('line-clamp-end'));

    const plain = await box(screen, 'clamp-plain', unit);
    const span = await box(screen, 'clamp-span', unit);
    const nested = await box(screen, 'clamp-nested', unit);
    const multi = await box(screen, 'clamp-multi', unit);
    const inlineStyle = await box(screen, 'clamp-inline-style', unit);
    const dynBefore = await box(screen, 'clamp-dynamic', unit);
    const unclamped = await box(screen, 'clamp-unclamped', unit);

    // Every 2-line-clamped container (20px line-height => ~40px) must match the plain clamped box
    // closely and stay strictly shorter than the unclamped reference box containing the same text.
    expect(unclamped.height, `unclamped height should exceed 3 lines, got ${unclamped.height}`).toBeGreaterThan(
      plain.height * 2,
    );
    for (const [label, b] of [
      ['clamp-span', span],
      ['clamp-nested', nested],
      ['clamp-multi', multi],
      ['clamp-inline-style', inlineStyle],
      ['clamp-dynamic (clamped)', dynBefore],
    ] as const) {
      expect(
        Math.abs(b.height - plain.height),
        `${label} height (${b.height}) must match plain 2-line clamp height (${plain.height})`,
      ).toBeLessThanOrEqual(2);
      expect(
        b.height,
        `${label} height (${b.height}) must be strictly shorter than unclamped (${unclamped.height})`,
      ).toBeLessThan(unclamped.height * 0.6);
    }

    const toggleClamp = screen.getByRole('button', 'Toggle clamp');
    await scrollPageUntilVisible(screen, mobile, toggleClamp);
    await toggleClamp.tap();
    await expect(async () => {
      const dynAfter = await box(screen, 'clamp-dynamic', unit);
      expect(
        dynAfter.height,
        `unclamped dynamic box (${dynAfter.height}) must expand near unclamped reference (${unclamped.height})`,
      ).toBeGreaterThan(plain.height * 2);
    }).toPass({ timeout: 5000 });
  },
);

/**
 * Finds the bounding box and pixel count of all pixels matching `pred` at or below `yStart`.
 * Only pixels belonging to a contiguous horizontal run of at least `minRun` matching pixels are
 * included so 1–2px ClearType subpixel fringes on adjacent text cannot expand the bounding box.
 */
function colorShapeStats(
  png: PNG,
  yStart: number,
  pred: (r: number, g: number, b: number) => boolean,
  minRun = 4,
): { count: number; x0: number; y0: number; x1: number; y1: number } {
  const { width, height, data } = png;
  let count = 0;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = Math.max(0, yStart); y < height; y++) {
    let runStart = -1;
    for (let x = 0; x <= width; x++) {
      const i = (y * width + x) * 4;
      const match = x < width && pred(data[i], data[i + 1], data[i + 2]);
      if (match) {
        if (runStart < 0) runStart = x;
      } else if (runStart >= 0) {
        const runLen = x - runStart;
        if (runLen >= minRun) {
          count += runLen;
          if (runStart < x0) x0 = runStart;
          if (x - 1 > x1) x1 = x - 1;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
        runStart = -1;
      }
    }
  }
  return { count, x0, y0, x1, y1 };
}

test(
  'mask-image clips background-color to an SVG alpha shape and re-tints dynamically',
  { tags: [...tags, 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await open({ app, device, platform, screen });
    const unit = await cssUnit(screen);
    const mobile = isMobile(platform);
    const showBtn = screen.getByRole('button', 'Show mask');
    await scrollPageUntilVisible(screen, mobile, showBtn);
    if (mobile && (await showBtn.boundingBox()).y / unit > 650) {
      await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
    }
    await showBtn.tap();
    await scrollPageUntilVisible(screen, mobile, screen.getByTestId('mask-status'));
    await expect(screen.getByText('mask:blue')).toBeVisible();

    // Scale `Show mask`'s bottom edge into screenshot physical pixels so the blue `.cell` boxes
    // and `.fade-row` buttons above `.mask-section` are excluded on 1x, 2x Retina, and 3x mobile
    // displays alike. If `Show mask` scrolled above the viewport on mobile, scan from `y = 0`.
    const pageBox = await box(screen, 'view-defaults-page', unit);
    const showBtnBottomCss = (await showBtn.isVisible())
      ? await showBtn.boundingBox().then((b) => (b.y + b.height) / unit)
      : 0;
    const isBlue = (r: number, g: number, b: number) => b > 180 && r < 110 && g > 55 && g < 165;
    // `#e11d48` is (225, 29, 72) in sRGB and ~(206, 54, 76) in Display P3; requiring `b > 48`
    // rejects `#ff0000` red borders whose Display P3 blue channel stays <= 35.
    const isRose = (r: number, g: number, b: number) => r > 175 && g < 95 && b > 48 && b < 135;
    const isWhite = (r: number, g: number, b: number) => r > 235 && g > 235 && b > 235;
    const pixel = (png: PNG, x: number, y: number): [number, number, number] => {
      const i = (y * png.width + x) * 4;
      return [png.data[i], png.data[i + 1], png.data[i + 2]];
    };

    const bluePng = PNG.sync.read(readFileSync(await app.screenshot('view-defaults-mask-blue')));
    const pxPerCss = bluePng.width / pageBox.width;
    const yStart = Math.min(bluePng.height - 1, Math.max(0, Math.floor(showBtnBottomCss * pxPerCss)));
    const minPx = Math.floor(28 * pxPerCss);
    const blueShape = colorShapeStats(bluePng, yStart, isBlue);
    const bw = blueShape.x1 - blueShape.x0 + 1;
    const bh = blueShape.y1 - blueShape.y0 + 1;
    expect(bw, `blue masked icon width (${bw}px) should be >= ${minPx}px`).toBeGreaterThanOrEqual(minPx);
    expect(bh, `blue masked icon height (${bh}px) should be >= ${minPx}px`).toBeGreaterThanOrEqual(minPx);
    expect(
      isBlue(...pixel(bluePng, (blueShape.x0 + blueShape.x1) >> 1, (blueShape.y0 + blueShape.y1) >> 1)),
      'center of SVG circle mask must be tinted blue (#2563eb)',
    ).toBe(true);
    for (const [cx, cy] of [
      [blueShape.x0, blueShape.y0],
      [blueShape.x1, blueShape.y0],
      [blueShape.x0, blueShape.y1],
      [blueShape.x1, blueShape.y1],
    ]) {
      expect(
        isWhite(...pixel(bluePng, cx, cy)),
        `corner (${cx}, ${cy}) outside SVG circle mask must remain white, got ${pixel(bluePng, cx, cy).join(',')}`,
      ).toBe(true);
    }
    const blueRatio = blueShape.count / (bw * bh);
    expect(
      blueRatio,
      `circle mask fill ratio (${blueRatio.toFixed(3)}) must be circular (~0.785), not solid 1.0`,
    ).toBeGreaterThan(0.6);
    expect(
      blueRatio,
      `circle mask fill ratio (${blueRatio.toFixed(3)}) must be circular (~0.785), not solid 1.0`,
    ).toBeLessThan(0.88);

    // Dynamically re-tint the masked icon from blue (#2563eb) to rose (#e11d48).
    await screen.getByRole('button', 'Retint mask').tap();
    await expect(screen.getByText('mask:rose')).toBeVisible();
    await new Promise((r) => setTimeout(r, 80));

    const rosePng = PNG.sync.read(readFileSync(await app.screenshot('view-defaults-mask-rose')));
    const remainingBlue = colorShapeStats(rosePng, yStart, isBlue);
    expect(remainingBlue.count, 'blue mask pixels must disappear after dynamic re-tint').toBeLessThan(10);

    const roseShape = colorShapeStats(rosePng, yStart, isRose);
    const rw = roseShape.x1 - roseShape.x0 + 1;
    const rh = roseShape.y1 - roseShape.y0 + 1;
    expect(rw, `rose masked icon width (${rw}px) should be >= ${minPx}px`).toBeGreaterThanOrEqual(minPx);
    expect(rh, `rose masked icon height (${rh}px) should be >= ${minPx}px`).toBeGreaterThanOrEqual(minPx);
    expect(
      isRose(...pixel(rosePng, (roseShape.x0 + roseShape.x1) >> 1, (roseShape.y0 + roseShape.y1) >> 1)),
      'center of SVG circle mask must re-tint to rose (#e11d48)',
    ).toBe(true);
    for (const [cx, cy] of [
      [roseShape.x0, roseShape.y0],
      [roseShape.x1, roseShape.y0],
      [roseShape.x0, roseShape.y1],
      [roseShape.x1, roseShape.y1],
    ]) {
      expect(
        isWhite(...pixel(rosePng, cx, cy)),
        `corner (${cx}, ${cy}) outside re-tinted SVG circle mask must remain white`,
      ).toBe(true);
    }
    const roseRatio = roseShape.count / (rw * rh);
    expect(roseRatio).toBeGreaterThan(0.6);
    expect(roseRatio).toBeLessThan(0.88);
  },
);
