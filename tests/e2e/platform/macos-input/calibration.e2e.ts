import { createMacInputDriver, cursorUnchanged } from '@bake-native/testing/macos-engine';
import { expect, test } from 'e2e';
import { macosApp } from '../../control/desktop.ts';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

const MACOS_CALIBRATION_REASON =
  'calibrates macOS window-addressed NSEvent.postToPid click edges, wheel edges, control toggles, cursor invariance, and pre-tap AX occlusion rejection';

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
      expect(cursorUnchanged(cursorBefore, cursorAfter, 0), 'system cursor must move 0.0px').toBe(true);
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
      expect(cursorUnchanged(cursorBefore, cursorAfter, 0), 'system cursor must move 0.0px').toBe(true);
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
      expect(cursorUnchanged(insideTopDown.cursorBefore, insideTopDown.cursorAfter, 0)).toBe(true);
      await expect(status).not.toHaveText('list scrollTop 0');
      const afterInsideTopDown = parseScrollTop(await status.textContent());
      expect(afterInsideTopDown).toBeGreaterThan(0);

      // 4px outside top edge of scrollport -> single wheel UP must NOT scroll list (dy == 0)
      const outsideTopUp = await driver.wheel(target, { x: midX, y: listBox.y - 4 }, { dx: 0, dy: 120 }, { steps: 1 });
      expect(cursorUnchanged(outsideTopUp.cursorBefore, outsideTopUp.cursorAfter, 0)).toBe(true);
      await expect(status).toHaveText(`list scrollTop ${afterInsideTopDown}`);

      // 4px inside top edge of scrollport -> single wheel UP MUST scroll list back up (dy != 0)
      const insideTopUp = await driver.wheel(target, { x: midX, y: listBox.y + 4 }, { dx: 0, dy: 60 }, { steps: 1 });
      expect(cursorUnchanged(insideTopUp.cursorBefore, insideTopUp.cursorAfter, 0)).toBe(true);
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
      expect(cursorUnchanged(insideBottom.cursorBefore, insideBottom.cursorAfter, 0)).toBe(true);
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
      expect(cursorUnchanged(outsideBottom.cursorBefore, outsideBottom.cursorAfter, 0)).toBe(true);
      await expect(status).toHaveText(`list scrollTop ${afterInsideBottom}`);

      // Engine-level locator swipe also drives real wheel scrolling on the scrollport.
      await list.swipe({ direction: 'down' });
      await expect(status).not.toHaveText(`list scrollTop ${afterInsideBottom}`);
      const afterSwipe = parseScrollTop(await status.textContent());
      expect(afterSwipe).toBeGreaterThan(afterInsideBottom);

      const cursorAfter = await driver.cursorPosition();
      expect(cursorUnchanged(cursorBefore, cursorAfter, 0), 'system cursor must move 0.0px').toBe(true);
    } finally {
      driver.close();
    }
  },
);

test(
  'macOS real clicks and drags toggle Switch, Checkbox, Radio, and move Slider with zero cursor warp',
  { tags: scenarioTags('react-shadcn-base'), ...only(['macos'], MACOS_CALIBRATION_REASON) },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'react-shadcn-base');
    await screen.getByRole('button', 'Studio kit').tap();

    const slider = screen.getByRole('slider').first();
    await screen.scrollUntilVisible(slider, { direction: 'down', timeout: 15000 });

    const teamRadio = screen.getByRole('radio', 'Team');
    const publicRadio = screen.getByRole('radio', 'Public');
    const notifySwitch = screen.getByRole('switch', 'Notify reviewers');
    const includeCheckbox = screen.getByRole('checkbox', 'Include source files');

    await expect(teamRadio).toBeChecked();
    await expect(publicRadio).not.toBeChecked();
    await expect(notifySwitch).toBeChecked();
    await expect(includeCheckbox).toBeChecked();
    await expect(slider).toBeVisible();

    const qualityLabel = screen.getByText(/^Quality \d+%$/);
    const parseQuality = (text: string) => Number(/Quality (\d+)%/.exec(text)?.[1] ?? -1);
    const initialQuality = parseQuality(await qualityLabel.textContent());
    expect(initialQuality).toBeGreaterThan(0);

    const driver = createMacInputDriver();
    try {
      const cursorBefore = await driver.cursorPosition();

      // Radio: real clicks switch selected option
      await publicRadio.tap();
      await expect(publicRadio).toBeChecked();
      await expect(teamRadio).not.toBeChecked();
      await teamRadio.tap();
      await expect(teamRadio).toBeChecked();
      await expect(publicRadio).not.toBeChecked();

      // Switch: real clicks toggle checked state and label
      await notifySwitch.tap();
      await expect(notifySwitch).not.toBeChecked();
      await expect(screen.getByText('Reviewers muted')).toBeVisible();
      await notifySwitch.tap();
      await expect(notifySwitch).toBeChecked();

      // Checkbox: real clicks toggle checked state
      await includeCheckbox.tap();
      await expect(includeCheckbox).not.toBeChecked();
      await includeCheckbox.tap();
      await expect(includeCheckbox).toBeChecked();

      // Slider: real click near left lowers value, real drag to right raises value
      const sliderBox = await slider.boundingBox();
      const midY = sliderBox.y + sliderBox.height / 2;
      const leftX = sliderBox.x + sliderBox.width * 0.15;
      const rightX = sliderBox.x + sliderBox.width * 0.85;

      await screen.tapAt({ x: leftX, y: midY });
      await expect(qualityLabel).not.toHaveText(`Quality ${initialQuality}%`);
      const afterLeft = parseQuality(await qualityLabel.textContent());
      expect(afterLeft, 'slider moves left on real click').toBeLessThanOrEqual(30);

      await screen.swipe({
        from: { x: leftX, y: midY },
        to: { x: rightX, y: midY },
        duration: 180,
      });
      await expect(qualityLabel).not.toHaveText(`Quality ${afterLeft}%`);
      const afterRight = parseQuality(await qualityLabel.textContent());
      expect(afterRight, 'slider moves right on real drag').toBeGreaterThanOrEqual(70);

      const cursorAfter = await driver.cursorPosition();
      expect(cursorUnchanged(cursorBefore, cursorAfter, 0), 'system cursor must move 0.0px').toBe(true);
    } finally {
      driver.close();
    }
  },
);

test(
  'macOS real clicks toggle native GPUI Switch controls with zero cursor warp',
  { tags: scenarioTags('universal-ui-react'), ...only(['macos'], MACOS_CALIBRATION_REASON) },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'universal-ui-react');

    const notifications = screen.getByRole('switch', 'Notifications');
    const rememberMe = screen.getByRole('switch', 'Remember me');
    await expect(notifications).toBeChecked();
    await expect(rememberMe).toBeChecked();

    const driver = createMacInputDriver();
    try {
      const cursorBefore = await driver.cursorPosition();

      await notifications.tap();
      await expect(notifications).not.toBeChecked();
      await notifications.tap();
      await expect(notifications).toBeChecked();

      await rememberMe.tap();
      await expect(rememberMe).not.toBeChecked();
      await rememberMe.tap();
      await expect(rememberMe).toBeChecked();

      const cursorAfter = await driver.cursorPosition();
      expect(cursorUnchanged(cursorBefore, cursorAfter, 0), 'system cursor must move 0.0px').toBe(true);
    } finally {
      driver.close();
    }
  },
);

test(
  'macOS real clicks select Radio options and toggle ARIA Checkbox and Switch with zero cursor warp',
  { tags: scenarioTags('a11y-overlays-react'), ...only(['macos'], MACOS_CALIBRATION_REASON) },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'a11y-overlays-react');

    const freeRadio = screen.getByRole('radio', 'Free');
    const proRadio = screen.getByRole('radio', 'Pro');
    const enterpriseRadio = screen.getByRole('radio', 'Enterprise');
    const checkbox = screen.getByRole('checkbox', 'Notifications');
    const compactSwitch = screen.getByRole('switch', 'Compact view');

    await expect(freeRadio).toBeChecked();
    await expect(proRadio).not.toBeChecked();
    await expect(enterpriseRadio).not.toBeChecked();
    await expect(checkbox).not.toBeChecked();
    await expect(compactSwitch).not.toBeChecked();

    const driver = createMacInputDriver();
    try {
      const cursorBefore = await driver.cursorPosition();

      // Radio: real clicks switch selected option across the radiogroup
      await proRadio.tap();
      await expect(proRadio).toBeChecked();
      await expect(freeRadio).not.toBeChecked();
      await enterpriseRadio.tap();
      await expect(enterpriseRadio).toBeChecked();
      await expect(proRadio).not.toBeChecked();

      // ARIA Checkbox & Switch: real clicks toggle checked state
      await checkbox.tap();
      await expect(checkbox).toBeChecked();
      await checkbox.tap();
      await expect(checkbox).not.toBeChecked();

      await compactSwitch.tap();
      await expect(compactSwitch).toBeChecked();
      await compactSwitch.tap();
      await expect(compactSwitch).not.toBeChecked();

      const cursorAfter = await driver.cursorPosition();
      expect(cursorUnchanged(cursorBefore, cursorAfter, 0), 'system cursor must move 0.0px').toBe(true);
    } finally {
      driver.close();
    }
  },
);
