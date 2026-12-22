import assert from 'node:assert/strict';
import { encodeExtraInlineCss, STYLE_KEY } from '../src/signal/style-keys.js';
import { createMockHost } from '../src/signal/mock-host.js';

// Encoder tests inspect the emitted CSS without a native linter.
const encodingHost = createMockHost();
export function encodeWithMockHost(style: unknown) {
  return encodeExtraInlineCss(style, { host: encodingHost });
}

// The host supplies value diagnostics. Unknown names fail in the JS encoder first.
export const invalidStyles = [
  ['textAlign', 'bogus'],
  ['display', 'table'],
  ['boxShadow', 'banana'],
  ['backgroudColor', 'red'],
] as const;

export function inlineCssHost() {
  const seen: string[] = [];
  const writes: string[] = [];
  const host = createMockHost({
    lintInlineStyle(css: string) {
      seen.push(css);
      return /bogus|table|banana/.test(css) ? 'unsupported value (css-value)' : null;
    },
  });
  const style = host.style;
  host.style = (node, key, value, unit) => {
    if (key === STYLE_KEY.textAlign) writes.push('textAlign=' + value);
    style(node, key, value, unit);
  };
  const attr = host.attr;
  host.attr = (node, name, value) => {
    if (name === 'style' && value) writes.push(value);
    attr(node, name, value);
  };
  return { host, seen, writes };
}

export const initialStyle = Object.freeze({ width: 10, fontFamily: 'monospace' });
export const rejectedStyle = Object.freeze({ width: 30, height: 40, textAlign: 'bogus' });
export const recoveredStyle = Object.freeze({ width: 50, fontFamily: 'serif' });

export function assertApplied(node, style: typeof initialStyle | typeof recoveredStyle) {
  assert.equal(node.styles.get(STYLE_KEY.width)?.value, style.width);
  assert.equal(node.styles.has(STYLE_KEY.height), false);
  assert.equal(node.attrs.get('style'), 'font-family:' + style.fontFamily + ';');
}
