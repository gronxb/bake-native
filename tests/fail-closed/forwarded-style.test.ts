import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'vitest';
import * as bakeCore from '../../packages/cli/dist/internal.js';
import { encodeExtraInlineCss } from '../../packages/core/src/signal/style-keys.js';
import { host } from '../../packages/react/src/checked-host.js';
import { transitionProperties } from '../../packages/react/src/forwarded-style.js';

test('forwarded styles reach bake-css-lint unchanged on every native target', () => {
  const styles = [
    ...[...transitionProperties, ''].flatMap((name) =>
      ['ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear', ''].flatMap((curve) =>
        ['', ' -65ms'].map((delay) => ({ transition: `${name} 0.4s ${curve}${delay}`.trim() })),
      ),
    ),
    { transition: 'none' },
    { transition: 'opacity 150ms ease, transform .2s linear' },
    { touchAction: 'auto' },
    { touchAction: 'none' },
    { appearance: 'auto' },
    { appearance: 'none' },
    { border: 0 },
    { border: 'none' },
    ...['width', 'height', 'padding', 'margin', 'gap', 'inset', 'maxWidth', 'paddingInline'].flatMap((key) =>
      ['calc(100% - 12px)', 'var(--size, 40px)', 'calc(2 * var(--size, 3rem))', 'calc(2em / 3)'].map((value) => ({
        [key]: value,
      })),
    ),
  ];
  const lint = (bakeCore as any).nativeTool('bake-css-lint');
  for (const target of ['ios', 'mac', 'android', 'windows']) {
    const sources = styles.map((style, index) => {
      const props = host('App', target, 'button', { style });
      const css = encodeExtraInlineCss(props.style);
      const [[key, value]] = Object.entries(style);
      assert.equal(css, key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase()) + ':' + value + ';');
      return { file: `style-${index}.css`, line: 1, css: `button{${css}}` };
    });
    const input = JSON.stringify({ target, sources });
    assert.deepEqual(JSON.parse(execFileSync(lint, { input, encoding: 'utf8' })), [], target);
  }
});
