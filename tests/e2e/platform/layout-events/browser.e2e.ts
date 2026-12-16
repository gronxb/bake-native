import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// tests/layout-events/react in a browser, where onLayout is @bake-native/react's own measurement
// (packages/react/src/browser-layout.js): the box as CSS lays it out, whatever transforms and scroll
// offsets are on it and around it, with its fractions, and an event only when that box changes.

const WEB = only(
  ['web'],
  "changes styles, scroll offsets and the focus through the DOM, and removes ViewTimeline, to drive the browser's onLayout",
);

test(
  'Pressable reports its untransformed border box relative to its scrolling static parent',
  { tags: scenarioTags('layout-events-react'), ...WEB },
  async ({ app, device, platform, screen, browser }: Fixtures) => {
    await openScenario({ app, device, platform }, 'layout-events-react');
    const initial = '12.75,24,85.25,24.5';
    await expect(screen.getByText(initial)).toBeVisible();

    // Wait past measurement and React delivery before checking that a visual change emitted nothing.
    async function reading(frame: string, count: number) {
      await browser!.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
          ),
      );
      const values = await browser!.evaluate(() => [
        document.getElementById('reading')?.textContent,
        document.getElementById('count')?.textContent,
      ]);
      expect(values).toEqual([frame, 'Events ' + count]);
    }
    await reading(initial, 1);
    const button = screen.getByRole('button', 'Measure');
    await button.longPress({ duration: 350 });
    await reading(initial, 1);
    await button.tap();
    await reading(initial, 1);
    await browser!.evaluate(() => {
      document.getElementById('parent')!.style.transform = 'scale(1.5)';
    });
    await reading(initial, 1);
    await browser!.evaluate(() => {
      const parent = document.getElementById('parent')!;
      parent.style.overflow = 'visible';
      parent.style.transform = 'scale(0)';
    });
    await reading(initial, 1);
    await browser!.evaluate(() => {
      const parent = document.getElementById('parent')!;
      parent.style.overflow = 'scroll';
      parent.style.transform = '';
      parent.scrollTop = 12;
      const outer = document.getElementById('outer')!;
      outer.scrollTop = 5;
      outer.style.transform = 'rotate(17deg) scale(.85, 1.3)';
      const box = document.getElementById('box')!;
      box.style.transformOrigin = '11px 20%';
      box.style.transform = 'translate(2px, 3px) rotate(-13deg)';
    });
    await reading(initial, 1);
    await browser!.evaluate(() => {
      document.getElementById('parent')!.classList.add('move-on-focus');
      document.getElementById('box')!.focus();
    });
    await reading('12.75,27.5,85.25,24.5', 2);
    await browser!.evaluate(() => document.getElementById('box')!.blur());
    await reading(initial, 3);
    await browser!.evaluate(() => {
      document.getElementById('outer')!.style.transform = 'scale(1.4) rotate(-30deg)';
      document.getElementById('spacer')!.style.height = '18.75px';
      document.getElementById('box')!.style.width = '102.5px';
    });
    await reading('12.75,30.25,102.5,24.5', 4);
    await browser!.evaluate(() => {
      document.getElementById('outer')!.style.transform = '';
    });
    await reading('12.75,30.25,102.5,24.5', 4);
    await screen.getByRole('button', 'Toggle listener').tap();
    await browser!.evaluate(() => {
      document.getElementById('spacer')!.style.height = '20px';
    });
    await reading('12.75,30.25,102.5,24.5', 4);
    await screen.getByRole('button', 'Toggle listener').tap();
    await reading('12.75,31.5,102.5,24.5', 5);
  },
);

test(
  'browsers without view timeline offsets retain fractional sizes',
  { tags: scenarioTags('layout-events-react'), ...WEB },
  async ({ app, device, platform, screen, browser }: Fixtures) => {
    await openScenario({ app, device, platform }, 'layout-events-react');
    const toggle = screen.getByRole('button', 'Toggle listener');
    await expect(screen.getByText('Events 1')).toBeVisible();
    await toggle.tap();
    await browser!.evaluate(() => Reflect.deleteProperty(window, 'ViewTimeline'));
    await toggle.tap();
    await expect(screen.getByText('13,24,85.25,24.5')).toBeVisible();
    await browser!.evaluate(() => {
      document.getElementById('parent')!.style.transform = 'rotate(20deg)';
      document.getElementById('box')!.style.width = '90.125px';
    });
    await expect(screen.getByText('13,24,90.125,24.5')).toBeVisible();
    await expect(screen.getByText('Events 3')).toBeVisible();
  },
);
