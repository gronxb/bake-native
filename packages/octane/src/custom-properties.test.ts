import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { customProperties } from '../../core/test/custom-properties.ts';

for (const checked of [true, false]) {
  test('Octane custom property conversion, checked=' + checked, async () => {
    vi.resetModules();
    vi.stubGlobal('__BAKE_DEV__', checked);
    try {
      const { octaneStyle } = await import('./style.js');
      for (const [value, text, accepted] of customProperties) {
        for (const style of [{ '--x': value }, [{ '--x': 'old' }, { '--x': value }]]) {
          const convert = () => octaneStyle([{ '--X': 5, width: 20 }, style]);
          if (!accepted && checked) assert.throws(convert, /--x.*supported subset/);
          else
            assert.deepEqual(convert(), {
              '--X': '5',
              width: 20,
              ...(accepted && text !== null ? { '--x': text } : {}),
            });
        }
      }
      if (checked) assert.throws(() => octaneStyle({ '--': 1 }), /supported subset/);
      else assert.deepEqual(octaneStyle({ '--': 1 }), {});
      assert.deepEqual(octaneStyle({ '--x': 42 }), { '--x': '42' });
    } finally {
      vi.unstubAllGlobals();
    }
  });
}
