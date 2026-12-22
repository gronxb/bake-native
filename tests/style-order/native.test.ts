import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { STYLE_KEY_NAMES } from '../../packages/core/src/signal/schema.js';
import { encodePropsStyles, flattenStyle } from '../../packages/core/src/signal/style-keys.js';
import { createStyleEngine } from '../../packages/core/src/style.js';
import { encodeWithMockHost as encodeExtraInlineCss } from '../../packages/core/test/inline-css-host.ts';
import { mergeStyle } from '../../packages/core/src/style-order.js';
import { octaneStyle, withDefaults } from '../../packages/octane/src/style.js';
import {
  FAMILIES,
  firstRenders,
  LONGHANDS,
  longhands,
  modelOf,
  styleOf,
  updates,
  WHOLE_FAMILIES,
  written,
  type Part,
} from './families.ts';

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

/** CSS declarations in order, with each logical side on its physical side in that direction. */
function resolved(declarations: [string, string][], rtl: boolean): [string, string][] {
  const out = new Map<string, string>();
  for (const [name, value] of declarations) {
    const inline = /^(padding|margin|inset)-inline-(start|end)$/.exec(name);
    const side = inline && ((inline[2] === 'start') === rtl ? 'right' : 'left');
    const key = inline ? (inline[1] === 'inset' ? side! : `${inline[1]}-${side}`) : name;
    for (const one of key === 'margin' || key === 'inset' ? LONGHANDS[key] : [key]) {
      out.delete(one);
      out.set(one, value);
    }
  }
  return [...out];
}

// The core takes these as CSS text and resolves them (bake-css), so the text has to keep the order.
for (const route of ['plain JavaScript', 'Octane']) {
  describe(`${route}, kept as CSS text`, () => {
    for (const [name, family] of Object.entries(WHOLE_FAMILIES)) {
      const cases: Record<string, Part[]> = { ...firstRenders(family) };
      for (const [update, [, next]] of Object.entries(updates(family))) cases[`after an update, ${update}`] = next;
      for (const [title, parts] of Object.entries(cases)) {
        for (const rtl of name.includes('logical') ? [false, true] : [false]) {
          test(`${name}, ${rtl ? 'rtl' : 'ltr'}: ${title}`, () => {
            const style = ROUTES[route].style(styleOf(parts));
            const css = [...(encodeExtraInlineCss(style) ?? '').matchAll(/([\w-]+):([^;]*);?/g)];
            const sent = [...encodePropsStyles({ style }, { checked: false })].map(([key, entry]) => {
              const name = STYLE_KEY_NAMES[key];
              const css = name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
              return [css, text(name, entry as any)] as [string, string];
            });
            // The core applies the numbers over the text.
            const used = resolved(
              [...css.map(([, key, value]) => [key, value === '0' ? '0px' : value] as [string, string]), ...sent],
              rtl,
            );
            const expected = resolved(parts.flat().flatMap(written), rtl);
            const sides = family.short[0].startsWith('border') ? (list: typeof used) => list : Object.fromEntries;
            assert.deepEqual(sides(used), sides(expected));
          });
        }
      }
    }
  });
}

test("the app's overflow wins over the overflowY of List and KeyboardAwareScrollView", () => {
  for (const merge of [mergeStyle, withDefaults]) {
    const used = coreUses(merge({ position: 'relative', overflowY: 'auto' }, { overflow: 'hidden' }));
    assert.deepEqual([used['overflow-x'], used['overflow-y']], ['hidden', 'hidden']);
  }
});

describe('StyleSheet.flatten and flattenStyle put the declarations in the same order', () => {
  for (const [name, family] of Object.entries(FAMILIES)) {
    for (const [title, parts] of Object.entries(firstRenders(family))) {
      test(`${name}: ${title}`, () => {
        const style = styleOf(parts);
        const expected = Object.entries(flattenStyle(style));
        assert.deepEqual(modelOf([expected as any]), modelOf(parts), 'flattenStyle');
        // `StyleSheet.flatten` leaves out a flex longhand that a later `flex` sets again.
        const sheet = engine.StyleSheet.flatten(style);
        assert.deepEqual(modelOf([Object.entries(sheet) as any]), modelOf(parts), 'StyleSheet.flatten');
        assert.deepEqual(
          Object.entries(sheet),
          expected.filter(([key]) => key in sheet),
          'the order of the names',
        );
      });
    }
  }
});

describe('Text takes every whiteSpace of the support list', () => {
  for (const checked of [true, false]) {
    test(checked ? 'checked build' : 'release build', () => {
      const { hostStyle, styleKind } = createStyleEngine(checked);
      const text = styleKind('Text', undefined);
      for (const [value, code] of Object.entries({ normal: 0, nowrap: 1, pre: 2, 'pre-wrap': 3, 'pre-line': 4 })) {
        const sent = [...encodePropsStyles({ style: hostStyle(text, { whiteSpace: value }) }, { checked })];
        assert.deepEqual(
          sent.map(([key, entry]: any) => [STYLE_KEY_NAMES[key], entry.value]),
          [['whiteSpace', code]],
          value,
        );
      }
    });
  }
});
