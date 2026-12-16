import type { Device } from '@e2e-dev/mobile';
import { expect, type Locator } from 'e2e';

export async function overlayPosition(input: Locator, action: Locator) {
  const field = await input.boundingBox();
  const button = await action.boundingBox();
  if (!field || !button) throw new Error('Expected both the input and the action on screen');
  return { field, button };
}

/** The driver reports the keyboard and locator bounds in the same screen coordinates. */
export async function expectRaisedOverlay(
  device: Device,
  input: Locator,
  action: Locator,
  before: Awaited<ReturnType<typeof overlayPosition>>,
) {
  const { keyboard } = await device.unstable_raw.client.capture.snapshot();
  if (keyboard?.kind !== 'visible' && keyboard?.kind !== 'derived') {
    throw new Error('Expected a measured software keyboard, got ' + JSON.stringify(keyboard));
  }
  const { field, button } = await overlayPosition(input, action);
  const lift = before.field.y - field.y;
  expect(lift, 'input moves up with the keyboard').toBeGreaterThan(field.height);
  expect(Math.abs(before.button.y - button.y - lift), 'action moves with the input').toBeLessThanOrEqual(2);
  expect(field.y).toBeGreaterThan(0);
  expect(field.y + field.height).toBeLessThanOrEqual(button.y);
  expect(button.y + button.height, 'action clears the keyboard').toBeLessThanOrEqual(keyboard.frame.y);
  return { field, button };
}
