import type { Device } from '@e2e-dev/mobile';
import { expect, test } from 'vitest';
import { keyboardTop } from './frame.ts';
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
