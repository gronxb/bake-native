import { expect, test } from 'vitest';
import { mobile } from '@e2e-dev/mobile';
import { macosTarget } from './macos.ts';
import { webTarget } from './web.ts';
import { windowsTarget } from './windows.ts';

// `typeFocused` (support/type-focused.ts) types through one of these; without it, a test that types fails.
test.each([
  ['web', () => webTarget().engine, 'browser'],
  ['windows', () => windowsTarget().engine, 'desktop'],
  ['macos', () => macosTarget({ driver: { close() {} } as never }).engine, 'desktop'],
  ['ios', () => mobile({ platform: 'ios' }), 'device'],
  ['android', () => mobile({ platform: 'android' }), 'device'],
] as const)('%s gives a test something to type with', (_name, engine, fixture) => {
  expect(Object.keys((engine() as { fixtures?: object }).fixtures ?? {})).toContain(fixture);
});
