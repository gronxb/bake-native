import { expect, test } from 'vitest';
import { installIntlNumberFormatPolyfill } from './intl-number-format.js';

test('fills compact notation and parts on a host with only decimal formatting', () => {
  class Limited {
    format(value: number) {
      return String(value);
    }
  }
  const host: any = { Intl: { NumberFormat: Limited } };
  installIntlNumberFormatPolyfill(host);
  const format = new host.Intl.NumberFormat('en-US', { notation: 'compact' });
  expect(format.format(1200000)).toBe('1.2M');
  expect(
    format
      .formatToParts(1200000)
      .map((part: Intl.NumberFormatPart) => part.value)
      .join(''),
  ).toBe('1.2M');
});
