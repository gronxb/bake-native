import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { STYLE_KEY_NAMES } from '../../packages/core/src/signal/schema.js';
import { encodeExtraInlineCss, encodePropsStyles, flattenStyle } from '../../packages/core/src/signal/style-keys.js';
import { createStyleEngine } from '../../packages/core/src/style.js';
import { octaneStyle } from '../../packages/octane/src/style.js';
import { FAMILIES, firstRenders, LONGHANDS, longhands, modelOf, styleOf, updates } from './families.ts';

const camel = (name: string) => name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
const LINES = ['solid', 'dashed', 'dotted', 'none'];
const OVERFLOWS = ['visible', 'hidden', 'scroll'];

function text(name: string, { value }: { value: number }): string {
  if (/color$/i.test(name)) return '#' + ((value >>> 0) & 0xffffff).toString(16).padStart(6, '0');
  if (name === 'borderStyle') return LINES[value];
  if (name.startsWith('overflow')) return OVERFLOWS[value];
  return /^flex(Grow|Shrink)?$/.test(name) ? String(value) : `${value}px`;
}

/**
 * The longhands that bake-core uses for what the encoder sends. The CSS text comes first, then the
 * numbers over it (merge.rs). Of the numbers a longhand always wins over its shorthand, whatever
 * was sent first (`unwrap_or(base_bw)` in style.rs): the core does not know the order.
 */
function coreUses(style: any): Record<string, string> {
  const used: Record<string, string> = {};
  for (const declaration of (encodeExtraInlineCss(style) ?? '').split(';')) {
    const [name, value] = declaration.split(/:(.*)/);
    if (value) Object.assign(used, Object.fromEntries(longhands([camel(name.trim()), value.trim()])));
  }
  const sent = [...encodePropsStyles({ style }, { checked: false })].map(([key, entry]) => [
    STYLE_KEY_NAMES[key],
    entry,
  ]) as [string, any][];
  const isShorthand = ([name]: [string, any]) => name === 'flex' || name in LONGHANDS;
  for (const [name, entry] of [...sent.filter(isShorthand), ...sent.filter((item) => !isShorthand(item))])
    Object.assign(used, Object.fromEntries(longhands([name, text(name, entry)])));
  return used;
}

const engine = createStyleEngine(false);
const View = engine.styleKind('View', undefined);
const sheets = (style: any) => {
  const list = [style].flat();
  engine.StyleSheet.create(Object.fromEntries(list.map((item, i) => [i, item])));
  return style;
};
const ROUTES: Record<string, { style: (style: any) => any; react: boolean }> = {
  'plain JavaScript': { style: (style) => style, react: false },
  React: { style: (style) => engine.hostStyle(View, style), react: true },
  'React with StyleSheet.create': { style: (style) => engine.hostStyle(View, sheets(style)), react: true },
  Octane: { style: octaneStyle, react: false },
};

for (const [route, { style, react }] of Object.entries(ROUTES)) {
  describe(route, () => {
    for (const [name, family] of Object.entries(FAMILIES)) {
      if (react && !family.react) continue;
      const cases = { ...firstRenders(family) };
      for (const [update, [, next]] of Object.entries(updates(family))) cases[`after an update, ${update}`] = next;
      for (const [title, parts] of Object.entries(cases)) {
        test(`${name}: ${title}`, () => {
          const expected = modelOf(parts);
          const used = coreUses(style(styleOf(parts, family.base)));
          assert.deepEqual(Object.fromEntries(Object.keys(expected).map((key) => [key, used[key]])), expected);
        });
      }
    }
  });
}

describe('StyleSheet.flatten and flattenStyle put the declarations in the same order', () => {
  for (const [name, family] of Object.entries(FAMILIES)) {
    for (const [title, parts] of Object.entries(firstRenders(family))) {
      test(`${name}: ${title}`, () => {
        const style = styleOf(parts);
        const expected = Object.entries(flattenStyle(style));
        assert.deepEqual(modelOf([expected as any]), modelOf(parts), 'flattenStyle');
        assert.deepEqual(Object.entries(engine.StyleSheet.flatten(style)), expected, 'StyleSheet.flatten');
      });
    }
  }
});
