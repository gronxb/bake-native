import type { Device } from '@e2e-dev/mobile';

type Snapshot = Awaited<ReturnType<Device['unstable_raw']['client']['capture']['snapshot']>>;
type Keyboard = Snapshot['keyboard'];

/** The keyboard with the frame the driver measured. Throws when it has none. */
export function measuredKeyboard(keyboard: Keyboard) {
  if (keyboard?.kind === 'visible' || keyboard?.kind === 'derived') return keyboard;
  throw new Error(
    `this device draws no keyboard: no frame was measured (${JSON.stringify(keyboard)}). ` +
      'This is not a fault of the app. apksim reports a keyboard as shown and draws none, and so does ' +
      "agent-device's test keyboard. Run this test on an emulator, a simulator or a phone with a real keyboard.",
  );
}

/**
 * Waits until the soft keyboard is up and has a window on the screen. For a test whose claim needs
 * that window: what the keyboard covers, moves or gives back. "Shown" alone is no proof of one.
 */
export async function expectKeyboardWindow(
  device: Device,
  after: string,
  { timeout = 15_000, interval = 250 }: { timeout?: number; interval?: number } = {},
): Promise<void> {
  const end = Date.now() + timeout;
  for (;;) {
    const { keyboard } = await device.unstable_raw.client.capture.snapshot();
    if (keyboard?.kind === 'visible' || keyboard?.kind === 'derived') return;
    if (Date.now() >= end) {
      if (!(await device.isKeyboardShown())) throw new Error(`${after}: the soft keyboard is not up`);
      measuredKeyboard(keyboard);
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

/**
 * The soft keyboard's top edge. The driver reports the keyboard and a locator's box in the same
 * screen coordinates. The keyboard must be up.
 */
export async function keyboardTop(device: Device) {
  const { keyboard, nodes } = await device.unstable_raw.client.capture.snapshot();
  // XCTest can report the prediction strip as a sibling above the docked keys.
  const top = measuredKeyboard(keyboard).frame.y;
  const strip = nodes.find(
    (node) => node.identifier === 'SystemInputAssistantView' && node.visibleToUser !== false,
  )?.rect;
  return strip && strip.y + strip.height >= top ? Math.min(top, strip.y) : top;
}
