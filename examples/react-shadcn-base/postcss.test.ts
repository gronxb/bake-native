import { expect, test } from 'vitest';
import postcss from 'postcss';
import config from './postcss.config.ts';

const input = `
  @layer theme, base, components, utilities;
  @layer utilities { .flex { flex-direction: column } }
  @layer base { .flex { flex-direction: row } }
  @layer theme { :root { --accent: blue } }
  @property --tw-ring { syntax: "*"; inherits: false; initial-value: transparent }
  .transition { transition-property: color, outline-color, background-color }
`;

test('native utilities follow the declared order and retain defaults and paint transitions', async () => {
  const { root, css } = await postcss(config.plugins.slice(1)).process(input, { from: 'index.css' });
  expect(css).not.toMatch(/@layer|@property|outline-color/);
  expect(css).toContain('--tw-ring: transparent');
  expect(css).toContain('transition-property: color, background-color');
  expect(root.nodes.map((node) => node.type === 'rule' && node.selector)).toEqual([
    '*',
    ':root',
    '.flex',
    '.flex',
    '.transition',
  ]);
  expect(css.indexOf('direction: row')).toBeLessThan(css.indexOf('direction: column'));
});

test('the browser sheet keeps its cascade and focus outlines', async () => {
  const { css } = await postcss(config.plugins.slice(1)).process(input, { from: 'collection/styles.css' });
  expect(css).toBe(input);
});
