import assert from 'node:assert/strict';
import { describe, test, vi } from 'vitest';
import { STYLE_KEY_NAMES, UNIT_AUTO } from '../../packages/core/src/signal/schema.js';
import { encodeExtraInlineCss, encodePropsStyles, flattenStyle } from '../../packages/core/src/signal/style-keys.js';
import { createStyleEngine } from '../../packages/core/src/style.js';
import { mergeStyle } from '../../packages/core/src/style-order.js';
import { octaneStyle, withDefaults } from '../../packages/octane/src/style.js';
import {
  FAMILIES,
  firstRenders,
  LONGHANDS,
  longhands,
  modelOf,
  styleOf,
  TEXT_FAMILIES,
  updates,
  WHOLE_FAMILIES,
  written,
  type Part,
} from './families.ts';

// A native bundle: on the web a style can carry comments (webSourceOrder).
vi.hoisted(() => Object.assign(globalThis, { __BAKE_TARGET__: 'ios' }));

const camel = (name: string) => name.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
const FLEX = ['flex-grow', 'flex-shrink', 'flex-basis'];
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

const kebab = (name: string) => name.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
// By unit code (schema.js).
const UNITS = ['px', '%', 'auto', '', 'fr', 'vw', 'vh', 'em', 'rem'];
/** A number with its unit, as CSS text. */
const unitText = (name: string, { value, unit }: { value: number; unit: number }) =>
  name.startsWith('flex-') && name !== 'flex-basis' ? String(value) : unit === UNIT_AUTO ? 'auto' : value + UNITS[unit];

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
    for (const one of LONGHANDS[camel(key)] ?? (key === 'flex' ? FLEX : [key])) {
      out.delete(one);
      out.set(one, value);
    }
  }
  return [...out];
}

// The core takes these as CSS text and resolves them (bake-css), so the text has to keep the order.
for (const [route, { style: apply, react }] of Object.entries(ROUTES)) {
  describe(`${route}, kept as CSS text`, () => {
    for (const [name, family] of Object.entries(WHOLE_FAMILIES)) {
      if (react && !family.react) continue;
      const cases: Record<string, Part[]> = { ...firstRenders(family) };
      for (const [update, [, next]] of Object.entries(updates(family))) cases[`after an update, ${update}`] = next;
      for (const [title, parts] of Object.entries(cases)) {
        for (const rtl of name.includes('logical') ? [false, true] : [false]) {
          test(`${name}, ${rtl ? 'rtl' : 'ltr'}: ${title}`, () => {
            const style = apply(styleOf(parts));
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

// A text of several values and a longhand of it: what the core uses for each side.
for (const [route, { style: apply }] of Object.entries(ROUTES)) {
  describe(`${route}, a text of several values`, () => {
    for (const [name, { short, long, split }] of Object.entries(TEXT_FAMILIES)) {
      for (const parts of [[[short, long]], [[long, short]], [[short], [long]], [[long], [short]]] as Part[][]) {
        test(`${name}: ${JSON.stringify(styleOf(parts))}`, () => {
          const style = apply(styleOf(parts));
          const text = [...(encodeExtraInlineCss(style) ?? '').matchAll(/([\w-]+):([^;]*);?/g)].map(
            ([, key, value]) => [key, value] as [string, string],
          );
          const sent = [...encodePropsStyles({ style }, { checked: false })].map(([key, entry]: [number, any]) => [
            kebab(STYLE_KEY_NAMES[key]),
            unitText(kebab(STYLE_KEY_NAMES[key]), entry),
          ]) as [string, string][];
          const expand = (list: [string, string][]) =>
            Object.fromEntries(list.flatMap(([key, value]) => (key === kebab(short[0]) ? split : [[key, value]])));
          assert.deepEqual(expand([...text, ...sent]), expand(parts.flat().flatMap(written)));
        });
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
