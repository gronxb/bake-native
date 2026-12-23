import { expect, type Screen, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { isMobile, tapsAtPoint } from '../../support/platform.ts';

test(
  'a press activates the target and its ancestors until release',
  { tags: scenarioTags('layout-events-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'layout-events-react');
    await expect(screen.getByTestId('press-order')).toHaveText('Press order');
    // A finger holds for longer than the 100 ms a press waits in content that scrolls, so the button is active
    // before the release. A quicker tap sends onPress at the release and onPressOut after it. A mouse never waits.
    const probe = screen.getByRole('button', 'Probe active');
    if (isMobile(platform)) await probe.longPress({ duration: 300 });
    else await probe.tap();
    await expect(screen.getByTestId('press-order')).toHaveText('Press order in out press');
    await expect(screen.getByText('Press widths 208/144')).toBeVisible();
    await expect(screen.getByText('Pointer up width 144')).toBeVisible();
    // A tap at the center starts outside the new :active box. The original target still
    // receives pointerdown, and its listener observes the smaller frame.
    await expect(screen.getByText('Shrunk width 0')).toBeVisible();
    const shrink = screen.getByRole('button', 'Shrink');
    if (tapsAtPoint(platform)) {
      const { x, y, width, height } = await shrink.boundingBox();
      await screen.tapAt({ x: x + width / 2, y: y + height / 2 });
    } else {
      await shrink.tap();
    }
    await expect(screen.getByText('Shrunk width 64')).toBeVisible();
  },
);

test(
  'a quick tap shows the pressed look, and a touch presses before that look ends',
  { tags: scenarioTags('layout-events-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'layout-events-react');
    await expect(screen.getByTestId('press-order')).toHaveText('Press order');
    await screen.getByRole('button', 'Probe active').tap();
    // #711: in content that scrolls, as this page does, a touch shows its press for at least 150 ms, and onPressOut
    // marks the end of that. onPress does not wait for it, so on iOS and Android it comes first. A mouse press ends
    // at the release, so on the web and on desktop onPressOut comes first.
    const order = isMobile(platform) ? 'in press out' : 'in out press';
    await expect(screen.getByTestId('press-order')).toHaveText(`Press order ${order}`);
    await expect(screen.getByText(/^Press widths 208\//)).toBeVisible();
    await expect(screen.getByText('Pointer up width 144')).toBeVisible();
  },
);

// tests/layout-events/react: a Pressable 85.25 × 24.5 px, 2.5 px from the left and 1.25 px below a
// 12.5 px spacer, inside a box with 7.25 px of padding and a 3 px border, itself inside a scrolling
// box. Its onLayout writes "x,y,width,height" and counts the events on screen.
//
// The border is the one length a screen changes: Chromium (Blink's SnapBorderWidth) and the core
// floor a border to whole device pixels, so 3 px is 3 at 1x, 2x and 3x but 7 / 2.625 at 2.625x.

/** A border `css` px wide as it lays out at `dpr`: whole device pixels, at least one. */
const snappedBorder = (css: number, dpr: number) => Math.max(1, Math.floor(css * dpr + 1e-6)) / dpr;

/** The reading on screen as numbers, and the frame it should be at the screen's pixel ratio. */
async function frames(screen: Screen) {
  const dprText = await screen.getByText(/^Device pixel ratio [\d.]+$/).textContent();
  const dpr = Number(/([\d.]+)$/.exec(dprText!)![1]);
  // From the parent's border box: border + 7.25 + 2.5 across, border + 7.25 + 12.5 + 1.25 down.
  const border = snappedBorder(3, dpr);
  const expected = [border + 9.75, border + 21, 85.25, 24.5];
  const text = await screen.getByText(/^-?[\d.]+,-?[\d.]+,[\d.]+,[\d.]+$/).textContent();
  return { expected, reported: text!.split(',').map(Number) };
}

/** The reported frame is the laid-out one, fractions kept (to the core's f32 precision). */
async function expectFrame(screen: Screen) {
  const { expected, reported } = await frames(screen);
  expect(reported).toHaveLength(4);
  for (const [i, name] of ['x', 'y', 'width', 'height'].entries())
    expect(reported[i], `onLayout ${name}`).toBeCloseTo(expected[i], 4);
}

test(
  'onLayout reports the border box relative to its parent on mount and when a listener is attached',
  { tags: scenarioTags('layout-events-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'layout-events-react');
    await expect(screen.getByText('Events 1', { exact: true })).toBeVisible();
    await expectFrame(screen);
    // A press scales the box while it is held (`:active`): a transform is not a layout change, so
    // the next event is the one a newly attached listener gets, with the same box.
    await screen.getByRole('button', 'Measure').tap();
    const toggle = screen.getByRole('button', 'Toggle listener');
    await toggle.tap();
    await expect(screen.getByText('Not listening', { exact: true })).toBeVisible();
    await toggle.tap();
    await expect(screen.getByText('Listening', { exact: true })).toBeVisible();
    await expect(screen.getByText('Events 2', { exact: true })).toBeVisible();
    await expectFrame(screen);
  },
);

test(
  'nested min, max, clamp and mixed percentage math resolve against container width',
  { tags: scenarioTags('layout-events-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'layout-events-react');
    // 300px container: min(200px,100%)=200, clamp(100px,50%,180px)=150,
    // calc(100% - min(40px,20%))=260, padding-left max(12px,min(10%,24px))=24, inline min(180px,100%)=180.
    await expect(screen.getByText('Math 200/150/260/24/180', { exact: true })).toBeVisible();
    await screen.getByRole('button', 'Toggle math container').tap();
    // 100px container: min=100, clamp=100, calc=80, padding-left=12, inline min=100.
    await expect(screen.getByText('Math 100/100/80/12/100', { exact: true })).toBeVisible();
  },
);
