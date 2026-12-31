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
const reading = (platform: 'ios' | 'android', ...keyboards: unknown[]) => {
  const snapshot = async () => ({ keyboard: keyboards.length > 1 ? keyboards.shift() : keyboards[0], nodes: [] });
  return { unstable_raw: { platform, client: { capture: { snapshot } } } } as unknown as Device;
};
const frame = { x: 0, y: 1500, width: 1080, height: 900 };
const shown = { kind: 'visibility-only', visible: true };
const soon = { timeout: 20, interval: 1 };
const failure = (device: Device) =>
  expectKeyboardWindow(device, 'the field tapped', soon).then(
    () => 'passed',
    (error: Error) => error.message,
  );

test('a keyboard with a measured frame passes, also when it comes up late', async () => {
  for (const platform of ['ios', 'android'] as const) {
    expect(await failure(reading(platform, { kind: 'visible', frame }))).toBe('passed');
    expect(await failure(reading(platform, { kind: 'derived', frame }))).toBe('passed');
    expect(await failure(reading(platform, { kind: 'absent' }, shown, { kind: 'visible', frame }))).toBe('passed');
  }
});

test('"shown" without a frame fails on Android and names what reports a keyboard without drawing one', async () => {
  for (const keyboard of [shown, { kind: 'unmeasurable', reason: 'keyboard-not-observed' }, undefined]) {
    const device = reading('android', keyboard);
    expect(await failure(device)).toMatch(/^the field tapped: no keyboard frame was measured .*: apksim/);
    await expect(keyboardTop(device)).rejects.toThrow(/^no keyboard frame was measured .*: apksim/);
  }
});

test('"shown" without a frame fails on iOS too, and does not name an Android tool', async () => {
  const message = await failure(reading('ios', shown));
  expect(message).toMatch(/^the field tapped: no keyboard frame was measured .*draws no keyboard\.$/);
  expect(message).not.toMatch(/apksim|agent-device/);
});

test('a keyboard that is not up is a failure of its own', async () => {
  for (const keyboard of [{ kind: 'absent' }, { kind: 'visibility-only', visible: false }]) {
    for (const platform of ['ios', 'android'] as const) {
      const device = reading(platform, keyboard);
      expect(await failure(device)).toMatch(/^the field tapped: the soft keyboard is not up \(\{.*\}\)$/);
      await expect(keyboardTop(device)).rejects.toThrow(/^the soft keyboard is not up/);
    }
  }
});
