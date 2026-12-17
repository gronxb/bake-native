import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { buildReferenceCss } from './fonts.ts';

describe('visual-parity/fonts', () => {
  test('injects Geist + antialiased smoothing on iOS and Android when geist is enabled', () => {
    const iosCss = buildReferenceCss({ platform: 'ios', geist: true, mono: false });
    assert.match(iosCss, /font-family: "Geist"/);
    assert.match(iosCss, /Geist-Variable\.ttf/);
    assert.doesNotMatch(iosCss, /GeistMono-Variable\.ttf/);
    assert.match(iosCss, /-webkit-font-smoothing: antialiased !important/);

    const androidMono = buildReferenceCss({ platform: 'android', geist: true, mono: true });
    assert.match(androidMono, /Geist-Variable\.ttf/);
    assert.match(androidMono, /GeistMono-Variable\.ttf/);
    assert.match(androidMono, /-webkit-font-smoothing: antialiased !important/);
  });

  test('skips Geist injection on mobile when fonts.geist is false, keeping antialiased smoothing', () => {
    const css = buildReferenceCss({ platform: 'ios', geist: false, mono: false });
    assert.doesNotMatch(css, /Geist-Variable\.ttf/);
    assert.match(css, /-webkit-font-smoothing: antialiased !important/);
  });

  test('leaves desktop targets free of Brownfield Geist injection and mobile smoothing overrides', () => {
    assert.equal(buildReferenceCss({ platform: 'windows', geist: true, mono: true }), '');
    const macCss = buildReferenceCss({ platform: 'macos', geist: true, mono: false });
    assert.match(macCss, /:where\(:root\) \{ font-family: -apple-system/);
    assert.match(macCss, /:where\(button, input, select, textarea\) \{ font-family: -apple-system/);
    assert.doesNotMatch(macCss, /Geist-Variable\.ttf/);
    assert.doesNotMatch(macCss, /-webkit-font-smoothing/);
    assert.match(
      buildReferenceCss({
        platform: 'macos',
        geist: true,
        mono: false,
        extraCss: 'body { caret-color: transparent; }',
      }),
      /body \{ caret-color: transparent; \}$/,
    );
  });
});
