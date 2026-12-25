import { readFileSync } from 'node:fs';
import { BUNDLES } from '@bake-native/testing/targets';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, SCENARIOS, scenarioTags } from '../../scenarios.ts';
import { scenarioLaunchPlan } from '../../support/scenario-launch.ts';
import { contrast, type Rgb, textOnBackground } from '../../support/text-contrast.ts';
import { only } from '../../support/platform.ts';

// A <Header> without colors in an app that shows its screen without a UINavigationController: the header is drawn in
// the page (BakeHeaderView), and its title has to be readable on that page, whatever mode the system is in.
const pages: Record<string, Rgb> = { light: [248, 250, 252], dark: [11, 14, 20] };

for (const [page, system] of [
  ['light', 'dark'],
  ['dark', 'light'],
] as const) {
  test(
    `the title of a header without a navigation bar is readable on a ${page} page in a ${system} system`,
    {
      ...only(['ios'], 'the navigation bar of iOS belongs to a UINavigationController, which an app may not have'),
      tags: scenarioTags('header-viewport-react'),
    },
    async ({ app, device, screen }: Fixtures) => {
      await device!.setAppearance(system);
      try {
        const args = scenarioLaunchPlan(SCENARIOS['header-viewport-react'], { props: { whole: page } }).ios();
        await device!.openApp(BUNDLES.iosBrownfield, {
          relaunch: true,
          launchArguments: [...args, '-BakeE2EPlainHost', '1'],
        });
        await expect(screen.getByText('mode: large', { exact: true })).toBeVisible();
        const title = screen.getByText('Viewport', { exact: true });
        await expect(title).toBeVisible();
        const { width } = await device!.viewport();
        const seen = textOnBackground(
          PNG.sync.read(readFileSync(await app.screenshot(`header-title-${page}`))),
          await title.boundingBox(),
          width,
        );
        for (const [k, value] of pages[page].entries()) {
          expect(Math.abs(seen.background[k] - value)).toBeLessThanOrEqual(6);
        }
        expect(contrast(seen.text, seen.background)).toBeGreaterThanOrEqual(7);
      } finally {
        await device!.setAppearance('light');
      }
    },
  );
}
