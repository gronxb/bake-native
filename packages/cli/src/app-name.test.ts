import { expect, test } from 'vitest';
import { appName } from './app-name.ts';

test('the name of package.json', () => {
  expect(appName('{"name":"@shop/orders"}', ['en', 'ko'])).toBe('@shop/orders');
  expect(appName('{"name":"orders"}')).toBe('orders');
});

test('only an app with more than one language needs a name', () => {
  for (const text of [null, '{}', '{"name":""}', '{"name":1}']) {
    expect(appName(text)).toBeUndefined();
    expect(appName(text, ['ko'])).toBeUndefined();
    expect(() => appName(text, ['en', 'ko'])).toThrow(
      /^package\.json needs a "name": locales has 2 languages \(en, ko\)/,
    );
  }
});
