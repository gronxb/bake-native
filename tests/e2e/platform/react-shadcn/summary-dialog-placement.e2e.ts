import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// examples/react-shadcn in the Brownfield host: the "Edit summary" confirmation is centered in the
// part of the screen the page has (below the host's native header bar), and its dimmer darkens that
// native header bar too, as a modal over the whole screen does. What the dialog is, what closes it
// and what it changes, on every platform: scenarios/react-shadcn/summary-dialog.e2e.ts.

const TRIGGER = 'Edit summary';
const TITLE = 'Pause weekly summary?';
const DESCRIPTION = 'Change when we send you an account summary.';

/** The mean luminance of the rows [yStartPx, yEndPx) of a screenshot. */
function meanBandLuminance(png: PNG, yStartPx: number, yEndPx: number): number {
  const y0 = Math.max(0, Math.min(png.height - 1, Math.round(yStartPx)));
  const y1 = Math.max(y0 + 1, Math.min(png.height, Math.round(yEndPx)));
  let sum = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 2) {
    for (let x = 0; x < png.width; x += 2) {
      const i = (y * png.width + x) * 4;
      sum += 0.299 * png.data[i] + 0.587 * png.data[i + 1] + 0.114 * png.data[i + 2];
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

test(
  'the summary dialog is centered below the native header bar and dims it',
  {
    tags: [...scenarioTags('react-shadcn'), 'parity'],
    ...only(['ios', 'android'], "reads the Brownfield host's native header bar above the page in a device screenshot"),
    timeout: 120000,
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await device!.setAppearance('light');
    await openScenario({ app, device, platform }, 'react-shadcn');
    const trigger = screen.getByRole('button', TRIGGER);
    await expect(trigger).toBeVisible();
    const viewport = await device!.viewport();
    const shot = async (name: string) => PNG.sync.read(readFileSync(await app.screenshot(name)));

    if (platform === 'ios') {
      const headingBox = (await screen.getByText('shadcn/ui', { exact: true }).last().boundingBox())!;
      const contentTop = Math.max(0, headingBox.y - 48);
      const before = await shot('edit-summary-before');
      const scale = before.width / viewport.width;
      const bandStart = Math.round(2 * scale);
      const bandEnd = Math.max(12, Math.round(Math.min(contentTop > 8 ? contentTop - 2 : 64, 88) * scale));
      const lumBefore = meanBandLuminance(before, bandStart, bandEnd);

      await screen.getByText(TRIGGER, { exact: true }).tap();
      await expect(screen.getByText(TITLE, { exact: true })).toBeVisible();
      await expect(screen.getByText('Cancel', { exact: true })).toBeVisible();
      // The dialog's open transition: measured once it has settled.
      await expect
        .poll(
          async () =>
            (
              await screen
                .getByTestId(/^radix-/)
                .first()
                .boundingBox()
            )?.width ?? 0,
        )
        .toBeGreaterThan(0);
      const dialog = (await screen
        .getByTestId(/^radix-/)
        .first()
        .boundingBox())!;
      expect(Math.abs(dialog.x + dialog.width / 2 - viewport.width / 2)).toBeLessThanOrEqual(8);
      expect(
        Math.abs(dialog.y + dialog.height / 2 - (contentTop + (viewport.height - contentTop) / 2)),
      ).toBeLessThanOrEqual(40);
      await expect
        .poll(async () => meanBandLuminance(await shot('edit-summary-open'), bandStart, bandEnd))
        .toBeLessThan(lumBefore - 6);
      return;
    }

    // Android: boxes in device pixels; the screen is 384 dp wide on the reference phone.
    const heading = screen.getByRole('heading', 'shadcn/ui');
    await expect(heading).toBeVisible();
    const headingBox = (await heading.boundingBox())!;
    const before = await shot('android-edit-summary-before');
    const scale = before.width / viewport.width;
    const dpScale = before.width / 384;
    const contentTop = Math.max(0, headingBox.y - Math.round(28 * (dpScale / scale)));
    // The native header bar's band: below the status bar, above the BakeNative content.
    const bandStart = Math.round(Math.min(contentTop * scale * 0.4, 40 * dpScale));
    const bandEnd = Math.max(
      bandStart + 12,
      Math.round(Math.min(contentTop > 8 ? (contentTop - 4) * scale : 88 * dpScale, 96 * dpScale)),
    );
    const lumBefore = meanBandLuminance(before, bandStart, bandEnd);

    await trigger.tap();
    await expect(screen.getByText(TITLE, { exact: true })).toBeVisible();
    await expect(screen.getByRole('button', 'Cancel')).toBeVisible();
    // The card: the box around its title, description and buttons.
    const boxes = (
      await Promise.all([
        screen.getByText(TITLE, { exact: true }).boundingBox(),
        screen.getByText(DESCRIPTION, { exact: true }).boundingBox(),
        screen.getByRole('button', 'Cancel').boundingBox(),
        screen.getByRole('button', 'Pause summary').boundingBox(),
      ])
    ).map((box) => box!);
    const minX = Math.min(...boxes.map((b) => b.x));
    const maxX = Math.max(...boxes.map((b) => b.x + b.width));
    const minY = Math.min(...boxes.map((b) => b.y));
    const maxY = Math.max(...boxes.map((b) => b.y + b.height));
    const coordScale = viewport.width / 384;
    expect(Math.abs((minX + maxX) / 2 - viewport.width / 2)).toBeLessThanOrEqual(Math.round(12 * coordScale));
    expect(Math.abs((minY + maxY) / 2 - (contentTop + (viewport.height - contentTop) / 2))).toBeLessThanOrEqual(
      Math.round(48 * coordScale),
    );
    await expect
      .poll(async () => meanBandLuminance(await shot('android-edit-summary-open'), bandStart, bandEnd))
      .toBeLessThan(lumBefore - 6);
  },
);
