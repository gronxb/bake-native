import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { validateInlineCssVarValue } from './css-var-validation.js';

describe('validateInlineCssVarValue', () => {
  test('accepts finite numbers and valid CSS custom property values', () => {
    for (const val of [
      0,
      8,
      -4.5,
      '8px',
      '0.625rem',
      '#111',
      'rgba(0, 0, 0, 0.5)',
      '222.2 84% 4.9%',
      "'Geist', sans-serif",
      '맑은고딕, sans-serif',
      '—',
      'var(--popover)',
      'var(--2ch)',
      'var(--10lh)',
      'var(--1ex)',
      'var(--_2ch)',
      'url(data:image/svg+xml;base64,PHN2Zz4=)',
      '/* note(1) */ #111',
      '"env(foo)"',
      'calc(var(--radius) * 0.6)',
      'env(safe-area-inset-top, 0px)',
      'color-mix(in oklab, currentcolor 50%, transparent)',
      'color-mix(in srgb, red, blue)',
      'oklch(0.6 0.2 250)',
      'oklab(0.5 0.1 0.1)',
      'lab(50% 20 30)',
      'lch(50% 40 200)',
      'color(srgb 0.2 0.4 0.6 / 0.8)',
      'color(srgb-linear 0.2 0.4 0.6)',
      'light-dark(#111, #eee)',
      'translateX(-50%) scale(1.1)',
      '16 / 9',
      '"a; b { c } (unbalanced"',
      'initial',
    ]) {
      assert.equal(validateInlineCssVarValue('--ok', val), null, `expected valid: ${String(val)}`);
    }
  });

  test('rejects unreadable syntax, non-primitives, unsupported functions, and unsupported units', () => {
    const cases: [unknown, RegExp][] = [
      [NaN, /finite number/],
      [Infinity, /finite number/],
      [true, /finite number or CSS value string/],
      [{ a: 1 }, /finite number or CSS value string/],
      ['   ', /blank/],
      ['12px\ncolor: red', /line breaks/],
      ['12px; color: red', /`;`/],
      ['{bad}', /`\{`/],
      ['a } b', /`\}`/],
      ['calc(10px + 2px', /unclosed `\(`/],
      ['calc(10px))', /unbalanced `\)`/],
      ['[1fr', /unclosed `\[`/],
      ['"unterminated', /unterminated string/],
      ['10px /* unclosed', /unclosed comment/],
      ['/* only comment */', /blank/],
      ['10px \\', /trailing backslash/],
      ['(\\") unknown-fn(1)', /unknown-fn/],
      ['color-mix(in bogus, red, blue)', /color-mix/],
      ['color(display-p3 1 0 0)', /display-p3/],
      ['color(rec2020 1 0 0)', /rec2020/],
      ['env(keyboard-inset-height)', /env\(keyboard-inset-height\)/],
      ['unknown-fn(1)', /unknown-fn/],
      ['var()', /invalid `var/],
      ['var(not-custom)', /invalid `var/],
      ['sepia(1)', /sepia/],
      ['10ch', /`ch`/],
      ['2lh', /`lh`/],
    ];
    for (const [val, pattern] of cases) {
      const reason = validateInlineCssVarValue('--bad', val);
      assert.ok(reason !== null, `expected rejection for ${String(val)}`);
      assert.match(reason, pattern, `unexpected reason for ${String(val)}: ${reason}`);
    }
    assert.equal(validateInlineCssVarValue('--bg', 'url(#grad)', { allowUrl: true }), null);
    assert.match(validateInlineCssVarValue('--bg', 'url(https://example.com/a.png)', { allowUrl: false }) ?? '', /url/);
  });
});
