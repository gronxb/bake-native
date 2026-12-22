import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';
import { PAGE_SWIPE_MS, pageSwipe } from '../../support/scroll.ts';

// Mobile native hosts (iOS UINavigationBar and Android BakeHeaderView / host Toolbar) draw opaque
// `<Header>` bars outside the page viewport:
// - 100vh, useWindowDimensions().height, and position: fixed; bottom: 0 all use rootH - opaqueBarH.
// - A 100vh page under an opaque header does not scroll even when swiped upward.
// - A transparent or hidden header subtracts 0 (restoring full root height) and updates both
//   100vh and useWindowDimensions().height immediately.
const mobileHeaderReason =
  'iOS and Android draw opaque <Header> bars outside the page viewport, whereas web and desktop render <Header> as in-flow CSS content inside the full root height';

const SETTLE_MS = 400;
const waitToSettle = () => new Promise((resolve) => setTimeout(resolve, SETTLE_MS));

async function readMetric(screen: Fixtures['screen'], prefix: string): Promise<number> {
  const text = String(await screen.getByText(new RegExp(`^${prefix}: \\d+$`)).textContent());
  return Number(text.slice(prefix.length + 2));
}

test(
  'opaque mobile native header subtracts bar height from 100vh and useWindowDimensions without scrolling',
  { ...only(['ios', 'android'], mobileHeaderReason), tags: scenarioTags('header-viewport-react') },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'header-viewport-react');
    await expect(screen.getByText('mode: large', { exact: true })).toBeVisible();
    await expect(screen.getByText('match: yes', { exact: true })).toBeVisible();
    await expect(screen.getByText('Fixed Footer', { exact: true })).toBeVisible();

    const opaqueLargeWinH = await readMetric(screen, 'winH');
    const opaqueLargePageH = await readMetric(screen, 'pageH');
    expect(Math.abs(opaqueLargePageH - opaqueLargeWinH)).toBeLessThanOrEqual(2);

    // Swipe up across the 100vh page under the opaque large-title header: if 100vh overflowed
    // by the header bar height (as on `main`), this scrolls the page so scrollY > 0.
    await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
    await waitToSettle();
    await expect(screen.getByText('scrollY: 0', { exact: true })).toBeVisible();

    // Switching to transparent header overlays the page -> restores full root height.
    await screen.getByText('Transparent', { exact: true }).tap();
    await expect(screen.getByText('mode: transparent', { exact: true })).toBeVisible();
    // An Android host Toolbar gives its space back on the next layout pass, so until then the old
    // sizes still match each other. Wait for the shown size itself to change.
    await expect(screen.getByText(`winH: ${opaqueLargeWinH}`, { exact: true })).toHaveCount(0);
    await expect(screen.getByText('match: yes', { exact: true })).toBeVisible();
    const transparentWinH = await readMetric(screen, 'winH');
    const transparentPageH = await readMetric(screen, 'pageH');
    expect(Math.abs(transparentPageH - transparentWinH)).toBeLessThanOrEqual(2);
    expect(transparentWinH - opaqueLargeWinH).toBeGreaterThanOrEqual(30);

    // Hidden header also uses full root height, matching transparent.
    await screen.getByText('Hidden', { exact: true }).tap();
    await expect(screen.getByText('mode: hidden', { exact: true })).toBeVisible();
    await expect(screen.getByText('match: yes', { exact: true })).toBeVisible();
    const hiddenWinH = await readMetric(screen, 'winH');
    expect(Math.abs(hiddenWinH - transparentWinH)).toBeLessThanOrEqual(2);

    // Switching back to opaque inline header shrinks both 100vh and useWindowDimensions().height
    // and the 100vh page still refuses to scroll on swipe.
    await screen.getByText('Opaque Inline', { exact: true }).tap();
    await expect(screen.getByText('mode: inline', { exact: true })).toBeVisible();
    await expect(screen.getByText(`winH: ${hiddenWinH}`, { exact: true })).toHaveCount(0);
    await expect(screen.getByText('match: yes', { exact: true })).toBeVisible();
    const opaqueInlineWinH = await readMetric(screen, 'winH');
    const opaqueInlinePageH = await readMetric(screen, 'pageH');
    expect(Math.abs(opaqueInlinePageH - opaqueInlineWinH)).toBeLessThanOrEqual(2);
    expect(hiddenWinH - opaqueInlineWinH).toBeGreaterThanOrEqual(30);
    await screen.swipe({ ...pageSwipe('down'), duration: PAGE_SWIPE_MS });
    await waitToSettle();
    await expect(screen.getByText('scrollY: 0', { exact: true })).toBeVisible();
    await expect(screen.getByText('Fixed Footer', { exact: true })).toBeVisible();
  },
);
