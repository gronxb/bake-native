import type { Device } from '@e2e-dev/mobile';

/**
 * The soft keyboard's top edge. The driver reports the keyboard and a locator's box in the same
 * screen coordinates. The keyboard must be up.
 */
export async function keyboardTop(device: Device) {
  const { keyboard } = await device.unstable_raw.client.capture.snapshot();
  if (keyboard?.kind !== 'visible' && keyboard?.kind !== 'derived') {
    throw new Error('Expected a measured software keyboard, got ' + JSON.stringify(keyboard));
  }
  return keyboard.frame.y;
}
