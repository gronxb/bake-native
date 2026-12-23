import type { Device } from '@e2e-dev/mobile';
import { expect, test } from 'vitest';
import { expectKeyboardWindow, keyboardTop } from './frame.ts';
import { coveredByKeyboard } from './reach.ts';

test('the iOS suggestion strip covers an action even when it clears the keys', async () => {
  const nodes = [{ identifier: 'SystemInputAssistantView', rect: { x: 0, y: 539, width: 402, height: 44 } }];
  const keyboard = { kind: 'derived', frame: { x: 0, y: 583, width: 402, height: 291 } };
  const snapshot = async () => ({ keyboard, nodes });
  const device = { unstable_raw: { client: { capture: { snapshot } } } } as unknown as Device;
  const send = { x: 33, y: 536.67, width: 336, height: 32 };
  expect(coveredByKeyboard(send, await keyboardTop(device))).toBe(true);
  nodes.length = 0;
  expect(coveredByKeyboard(send, await keyboardTop(device))).toBe(false);
});

/** A device that gives these readings one after the other, then the last one again. */
const reading = (shown: boolean, ...keyboards: unknown[]) => {
  const snapshot = async () => ({ keyboard: keyboards.length > 1 ? keyboards.shift() : keyboards[0], nodes: [] });
  return {
    isKeyboardShown: async () => shown,
    unstable_raw: { client: { capture: { snapshot } } },
  } as unknown as Device;
};
const frame = { x: 0, y: 1500, width: 1080, height: 900 };
const soon = { timeout: 20, interval: 1 };

test('a keyboard with a measured frame passes, also when it comes up late', async () => {
  await expectKeyboardWindow(reading(true, { kind: 'visible', frame }), 'the field tapped', soon);
  await expectKeyboardWindow(reading(true, { kind: 'derived', frame }), 'the field tapped', soon);
  const late = reading(true, { kind: 'visibility-only', visible: true }, { kind: 'visible', frame });
  await expectKeyboardWindow(late, 'the field tapped', soon);
});

test('"shown" without a frame fails and says that the device draws no keyboard', async () => {
  for (const keyboard of [{ kind: 'visibility-only', visible: true }, { kind: 'unmeasurable' }, undefined]) {
    const device = reading(true, keyboard);
    await expect(expectKeyboardWindow(device, 'the field tapped', soon)).rejects.toThrow(
      /this device draws no keyboard.*apksim/,
    );
    await expect(keyboardTop(device)).rejects.toThrow(/this device draws no keyboard.*apksim/);
  }
});

test('a keyboard that is not up is a failure of its own', async () => {
  const device = reading(false, { kind: 'absent' });
  await expect(expectKeyboardWindow(device, 'the field tapped', soon)).rejects.toThrow(
    /^the field tapped: the soft keyboard is not up$/,
  );
});
