import { createMacInputDriver, cursorUnchanged } from '@bake-native/testing/macos-engine';
import { expect, test } from 'e2e';
import { macosApp } from '../../control/desktop.ts';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

const MACOS_CALIBRATION_REASON =
  'calibrates macOS window-addressed NSEvent.postToPid click edges, wheel edges, cursor invariance, and pre-tap AX occlusion rejection';

function parseScrollTop(text: string): number {
  const match = /list scrollTop (-?\d+)/.exec(text);
  if (!match) throw new Error(`Expected "list scrollTop <n>", got ${JSON.stringify(text)}`);
  return Number(match[1]);
}

test(
  'macOS real click edge calibration: top-4 miss, top+2 hit, bottom-2 hit, bottom+4 miss with zero cursor warp',
  { tags: scenarioTags('dialog-clicks-react'), ...only(['macos'], MACOS_CALIBRATION_REASON) },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'dialog-clicks-react');
    const behind = screen.getByRole('button', 'Behind');
    await expect(behind).toBeVisible();
    await expect(screen.getByText('Behind pressed 0')).toBeVisible();

    const box = await behind.boundingBox();
    const midX = box.x + box.width / 2;
    const top = box.y;
    const bottom = box.y + box.height;

    const driver = createMacInputDriver();
    try {
      const cursorBefore = await driver.cursorPosition();

      // 4px outside top edge -> MISS
      await screen.tapAt({ x: midX, y: top - 4 });
      await expect(screen.getByText('Behind pressed 0')).toBeVisible();

      // 2px inside top edge -> HIT
      await screen.tapAt({ x: midX, y: top + 2 });
      await expect(screen.getByText('Behind pressed 1')).toBeVisible();

      // 2px inside bottom edge -> HIT
      await screen.tapAt({ x: midX, y: bottom - 2 });
      await expect(screen.getByText('Behind pressed 2')).toBeVisible();

      // 4px outside bottom edge -> MISS
      await screen.tapAt({ x: midX, y: bottom + 4 });
      await expect(screen.getByText('Behind pressed 2')).toBeVisible();

      // Located real click (activates app, passes pre-tap AX occlusion check, posts NSEvent to pid) -> HIT
      await behind.tap();
      await expect(screen.getByText('Behind pressed 3')).toBeVisible();

      const cursorAfter = await driver.cursorPosition();
      expect(cursorUnchanged(cursorBefore, cursorAfter), 'system cursor must not move').toBe(true);
    } finally {
      driver.close();
    }
  },
);

test(
  'macOS pre-tap occlusion calibration: covered element fails loudly instead of clicking through or falling back to AXPress',
  { tags: scenarioTags('modal-dialog'), ...only(['macos'], MACOS_CALIBRATION_REASON) },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'modal-dialog');
    const covered = screen.getByRole('button', 'Absolute layer');
    const cover = screen.getByRole('button', 'Nested relative');
    await screen.scrollUntilVisible(cover, { direction: 'down', timeout: 15000 });
    await expect(covered).toBeVisible();
    await expect(cover).toBeVisible();
    await expect(screen.getByText('Paint hit: none')).toBeVisible();

    const driver = createMacInputDriver();
    try {
      const cursorBefore = await driver.cursorPosition();

      // "Absolute layer" is covered at its center by "Nested relative": tap() must fail loudly
      // with an occlusion diagnostic naming the covering element, never clicking through or
      // falling back to AXPress.
      const errorMessage = await covered.tap({ timeout: 4000 }).then(
        () => '',
        (error: Error) => error.message,
      );
      expect(errorMessage, 'covered tap must fail with occlusion diagnostic').toContain('covered by');
      expect(errorMessage, 'diagnostic must identify covering element').toContain('Nested relative');
      await expect(screen.getByText('Paint hit: none'), 'covered target must remain unclicked').toBeVisible();

      // Tapping the uncovered front element succeeds via real click.
      await cover.tap();
      await expect(screen.getByText('Paint hit: inner')).toBeVisible();

      const cursorAfter = await driver.cursorPosition();
      expect(cursorUnchanged(cursorBefore, cursorAfter), 'system cursor must not move').toBe(true);
    } finally {
      driver.close();
    }
  },
);

test(
  'macOS real wheel edge calibration: inside scrollport scrolls, 4px outside scrollport does not scroll, cursor unchanged',
  { tags: scenarioTags('scroll-react'), ...only(['macos'], MACOS_CALIBRATION_REASON) },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'scroll-react');
    const status = screen.getByTestId('status');
    const list = screen.getByTestId('list');
    await expect(status).toHaveText('list scrollTop 0');
    await expect(list).toBeVisible();

    const listBox = await list.boundingBox();
    const midX = listBox.x + listBox.width / 2;
    const target = { appPath: macosApp() };

    const driver = createMacInputDriver();
    try {
      const cursorBefore = await driver.cursorPosition();

      // 4px inside top edge of scrollport -> list MUST scroll down (dy != 0)
      const insideTopDown = await driver.wheel(
        target,
        { x: midX, y: listBox.y + 4 },
        { dx: 0, dy: -120 },
        { steps: 1 },
      );
      expect(cursorUnchanged(insideTopDown.cursorBefore, insideTopDown.cursorAfter)).toBe(true);
      await expect(status).not.toHaveText('list scrollTop 0');
      const afterInsideTopDown = parseScrollTop(await status.textContent());
      expect(afterInsideTopDown).toBeGreaterThan(0);

      // 4px outside top edge of scrollport -> single wheel UP must NOT scroll list (dy == 0)
      const outsideTopUp = await driver.wheel(target, { x: midX, y: listBox.y - 4 }, { dx: 0, dy: 120 }, { steps: 1 });
      expect(cursorUnchanged(outsideTopUp.cursorBefore, outsideTopUp.cursorAfter)).toBe(true);
      await expect(status).toHaveText(`list scrollTop ${afterInsideTopDown}`);

      // 4px inside top edge of scrollport -> single wheel UP MUST scroll list back up (dy != 0)
      const insideTopUp = await driver.wheel(target, { x: midX, y: listBox.y + 4 }, { dx: 0, dy: 60 }, { steps: 1 });
      expect(cursorUnchanged(insideTopUp.cursorBefore, insideTopUp.cursorAfter)).toBe(true);
      await expect(status).not.toHaveText(`list scrollTop ${afterInsideTopDown}`);
      const afterInsideTopUp = parseScrollTop(await status.textContent());
      expect(afterInsideTopUp).toBeLessThan(afterInsideTopDown);

      // 4px inside bottom edge of scrollport -> single wheel DOWN MUST scroll list further down
      const insideBottom = await driver.wheel(
        target,
        { x: midX, y: listBox.y + listBox.height - 4 },
        { dx: 0, dy: -120 },
        { steps: 1 },
      );
      expect(cursorUnchanged(insideBottom.cursorBefore, insideBottom.cursorAfter)).toBe(true);
      await expect(status).not.toHaveText(`list scrollTop ${afterInsideTopUp}`);
      const afterInsideBottom = parseScrollTop(await status.textContent());
      expect(afterInsideBottom).toBeGreaterThan(afterInsideTopUp);

      // 4px outside bottom edge of scrollport -> single wheel DOWN must NOT scroll list (dy == 0)
      const outsideBottom = await driver.wheel(
        target,
        { x: midX, y: listBox.y + listBox.height + 4 },
        { dx: 0, dy: -120 },
        { steps: 1 },
      );
      expect(cursorUnchanged(outsideBottom.cursorBefore, outsideBottom.cursorAfter)).toBe(true);
      await expect(status).toHaveText(`list scrollTop ${afterInsideBottom}`);

      // Engine-level locator swipe also drives real wheel scrolling on the scrollport.
      await list.swipe({ direction: 'down' });
      await expect(status).not.toHaveText(`list scrollTop ${afterInsideBottom}`);
      const afterSwipe = parseScrollTop(await status.textContent());
      expect(afterSwipe).toBeGreaterThan(afterInsideBottom);

      const cursorAfter = await driver.cursorPosition();
      expect(cursorUnchanged(cursorBefore, cursorAfter), 'system cursor must not move').toBe(true);
    } finally {
      driver.close();
    }
  },
);
