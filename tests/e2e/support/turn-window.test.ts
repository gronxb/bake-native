import assert from 'node:assert/strict';
import { test } from 'vitest';
import { turnWindow } from './turn-window.ts';

test('a phone is rotated and rotated back', async () => {
  for (const platform of ['ios', 'android']) {
    const turns: string[] = [];
    const device = { setOrientation: async (to: string) => void turns.push(to) };
    await turnWindow({ platform, device }, 'landscape');
    await turnWindow({ platform, device }, 'portrait');
    assert.deepEqual(turns, ['landscape-left', 'portrait']);
  }
});

test('a browser viewport swaps its sides and gets them back', async () => {
  const sizes: unknown[] = [];
  const browser = { setViewport: async (size: unknown) => void sizes.push(size) };
  await turnWindow({ platform: 'web', browser }, 'landscape');
  await turnWindow({ platform: 'web', browser }, 'portrait');
  assert.deepEqual(sizes, [
    { width: 874, height: 402 },
    { width: 402, height: 874 },
  ]);
});

test('a target that cannot turn its window fails instead of passing unturned', async () => {
  for (const platform of ['macos', 'windows']) {
    await assert.rejects(turnWindow({ platform }, 'landscape'), new RegExp(`the ${platform} engine cannot resize`));
  }
  await assert.rejects(turnWindow({ platform: 'ios' }, 'landscape'), /device fixture/);
  await assert.rejects(turnWindow({ platform: 'web' }, 'landscape'), /browser fixture/);
});
