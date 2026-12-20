import type { Device } from '@e2e-dev/mobile';

/**
 * The soft keyboard's top edge. The driver reports the keyboard and a locator's box in the same
 * screen coordinates. The keyboard must be up.
 */
export async function keyboardTop(device: Device) {
  const { keyboard, nodes } = await device.unstable_raw.client.capture.snapshot();
  if (keyboard?.kind !== 'visible' && keyboard?.kind !== 'derived') {
    throw new Error('Expected a measured software keyboard, got ' + JSON.stringify(keyboard));
  }
  // XCTest can report the prediction strip as a sibling above the docked keys.
  const top = keyboard.frame.y;
  const strip = nodes.find(
    (node) => node.identifier === 'SystemInputAssistantView' && node.visibleToUser !== false,
  )?.rect;
  return strip && strip.y + strip.height >= top ? Math.min(top, strip.y) : top;
}
