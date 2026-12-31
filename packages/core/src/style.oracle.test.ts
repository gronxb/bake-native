/*
This oracle owns packages/core/src/style.js and packages/core/src/signal/style-transform.js.
StyleSheet composition preserves the winning declarations, checked calls reject invalid input,
hostStyle returns the same units, edges and flex values on a fresh conversion and on a cached
sheet, and signal transform encoding preserves the W3C CSS Transforms matrix across canonical
direct slots and ordered CSS fallback text.

```ts
StyleSheet.flatten([{ flexGrow: 2 }, [false, { flex: 0 }]]) // → { flex: 0 }
hostStyle(view, { marginLeft: 0, marginHorizontal: 3, margin: 5 }) // → 5 on every edge: margin is last
hostStyle(view, { margin: 5, marginHorizontal: 3, marginLeft: 0 }) // → left 0, right 3, top and bottom 5
hostStyle(view, { flex: -1 }) // → grow 0, shrink 1, basis 'auto' with the view defaults
hostStyle(text, [title, { fontSize: 18 }]) // → title with fontSize '1.125rem', even on a cache hit
validateStyleProperty('width', '12px') // → passes; '12', '12foo' and -8 throw an error naming width
hostStyle(view, { boxShadow: 'none', color: 'red' }) // → as written, on a View too; `maskImage` throws, or warns in a release app
encodePropsStyles({ style: { transform: transform().translate(10, 0).rotate(45).translate(10, 0) } })
// → no direct transform keys; encodeExtraInlineCss emits ordered CSS text whose matrix matches Chromium within 0.001
```

Why can a patch with just shadowOffset change an entire boxShadow? The sheet stores
declarations, but the host sees resolved values. An offset must combine with the sheet's
color and blur. Likewise a new flex shorthand starts a new set of longhands, and a new
padding shorthand sets all four edges again. And why cannot every transform
list encode into separate translate/rotate/skew/scale keys? Core composes separate keys in
one fixed order (`T * R * Skew * S`) with one value per axis, so repeating an axis or
reordering operations changes the final matrix unless the ordered list falls back to CSS text.

For every nested composition, the last declaration wins, ignoring falsy parts and
discarding longhands older than the last finite or text flex (style.d.ts and style.test.ts).
For every style, a later declaration wins over an earlier one that sets the same side, whether
either is a shorthand or a longhand; an array counts as its entries one after another (CSS
Cascade 5, order of appearance, and CSSOM; Decision by Audit on Issue #584, 2026-12-23).
A text shorthand names one to four sides, clockwise from the top (CSS Box 4), with any white
space between them.
For every finite supported flex, positive, zero and -1 give (v,1,0), (0,0,auto) and
(0,1,auto) respectively, with later overrides and unrelated defaults intact. A text flex
gives the three parts of CSS Flexbox 7.1.1. One that core does not split stays as written and
ends the default longhands.
For every margin, padding or flex whose parts a function holds, it stays as written, and a longhand
of its own next to it follows the order of the style (Decision by Audit on #763, 2026-12-23).
On the web each of the two carries a comment with both, so a change of one writes both
(style-order.oracle.test.ts checks the update).
For every sheet and patch, cached conversion owes the same fields as fresh conversion,
even across repeated writes, skipped declarations and different component defaults.
For every property of the CSS engine, a checked style of a View, a Text and a TextInput takes it;
for every other key and every unsupported value, it rejects the declaration. A property of the CSS
engine is a name that its inline parser accepts and the support list does not refuse, so `maskImage`
is none. Container queries are outside the CSS subset (AGENTS.md), so `containerType` is none either.
Text properties are for a View too, because the text inside inherits them (CSS Cascade 5).
A value is supported when the CSS grammar of the subset has it (Values 4, Sizing 3, Box 4, Text 3).
For every unchecked style, a property of the CSS engine reaches the host as written, on a View too;
any other name drops out, with one warning for each name and run that holds no value.
Numbers remain dp except for font size and line height in sixteenths of a rem, and text stays
as written.
For every shadow, native preserves its fields and web combines offset, blur and opacity
into one visible shadow (style.test.ts and signal/signal.test.ts).
For every transform list of up to 5 operations across Transform builder instances, RN
transform arrays, and CSS transform strings, separate numeric STYLE_KEY entries are used
only when the operations are strictly in core's canonical `T -> R -> Skew -> S` order with
no repeated axis (and at most one skew), and otherwise ordered CSS text is emitted so the
composed 2D matrix matches W3C CSS Transforms / Chromium within 0.001.

The model searches declaration positions, writes edges in source order, and
evaluates transform chains by applying geometric point transforms right-to-left to the
basis points (0, 0), (1, 0), and (0, 1). Angles use the written input because scaling
can amplify rounding in fractional turns. It generates legal values and their invalid
neighbors by type, and constructs colors from channels so it never has to parse them.
Lengths are a number and a unit; a table of units, signs and words per property, written from
the grammar, decides them. The driver plays the native host: it gives production the real
CSS checker as `lintInlineStyle`, which the model never asks.
Cache histories compare two public paths because convert is private. Drivers observe
returns, identity where reuse matters, rejection at each public boundary, and the 2D
affine matrix core composes from the emitted direct keys or fallback CSS text.

Limits are acyclic plain styles, bounded arrays, representative CSS tokens, px/numeric
translate offsets and bounded skew angles (away from ±90deg asymptotes) for layout-free
matrix comparison. Layout, rasterization and native drawing belong to the host.
*/
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import fc from 'fast-check';
import { vi } from 'vitest';
import { getStyleOverlay } from './direct-style.js';
import {
  STYLE_KEY,
  UNIT_DEG,
  UNIT_POINT,
  UNIT_RAD,
  encodeExtraInlineCss,
  encodePropsStyles,
  parseDim,
} from './signal/style-keys.js';
import { UNIT_AUTO, UNIT_PERCENT, UNIT_REM } from './signal/schema.js';
import { encodeTransformFallbackCss, parseScaleNum } from './signal/style-transform.js';

import { nativeTool } from '../../cli/src/toolchain.ts';
import { transform } from './transform.js';
import { webSourceOrder } from './style-order.js';

// Loading the registry is part of using the API. Keep import failures inside the
// driver boundary so a broken registration produces a law verdict.
const api = await import('./style.js').catch((error: unknown) => ({ error }));
function engine(checked: boolean) {
  if ('error' in api) throw api.error;
  return api.createStyleEngine(checked);
}
// Octane makes its engine while it loads.
const octane = await import('../../octane/src/style.js').catch((error: unknown) => ({ error }));
function octaneStyle(style: unknown, own?: Style): Style {
  if ('error' in octane) throw octane.error;
  return octane.octaneStyle(style, own);
}

type Style = Record<string, unknown>;
/** A value as the element gets it: a number has its unit, and a comment says nothing. */
const cssText = (name: string, value: unknown) =>
  typeof value === 'number'
    ? `${value}${/^(?:flex(?:Grow|Shrink)|opacity)$/.test(name) ? '' : 'px'}`
    : typeof value === 'string'
      ? value.replace(/\/\*.*\*\/$/s, '')
      : value;
/**
 * The longhands that an element has after the declarations of `style`, one after another. A text stays one value in
 * the style. Its sides are the ones of CSS Box 4. Three flex values are
 * grow, shrink and basis; `flex` says what any other flex text of the history stands for.
 */
function shown(style: Style | undefined, flex: Record<string, Style> = {}) {
  const out: Style = {};
  const set = (name: string, value: unknown) => {
    delete out[name];
    out[name] = cssText(name, value);
  };
  for (const [name, written] of Object.entries(style ?? {})) {
    const value = cssText(name, written);
    const parts = name === 'flex' ? longhands : name === 'margin' || name === 'padding' ? boxSides(name) : [];
    if (parts.length === 0) set(name, written);
    else if (name === 'flex' && flex[value as string] && !flex[value as string].flex)
      for (const [part, own] of Object.entries(flex[value as string])) set(part, own);
    else if (name === 'flex' && /^\S+ \S+ \S+$/.test(String(value)))
      String(value)
        .split(' ')
        .forEach((part, i) => set(parts[i], part));
    else if (name === 'flex' || String(value).startsWith('var(')) {
      for (const part of parts) delete out[part];
      set(name, value);
    } else {
      const [top, right = top, bottom = top, left = right] = String(value).match(/calc\(.*?\)\)|\S+/g)!;
      [top, right, bottom, left].forEach((side, i) => set(parts[i], side));
    }
  }
  return out;
}
const longhands = ['flexGrow', 'flexShrink', 'flexBasis'];
const flexUnits: Record<number, string> = { [UNIT_POINT]: 'px', [UNIT_PERCENT]: '%', [UNIT_REM]: 'rem' };
/**
 * What bake-core gets of a style whose flex values are the only ones: the CSS text of the encoder, then its numbers
 * over it (css_bridge/merge.rs). The slot of a whole `flex` is one number, with the meaning of the number.
 */
function inCore(style: Style, texts: Record<string, Style>) {
  const css = encodeExtraInlineCss(style) as string;
  const out = shown(
    Object.fromEntries(
      [...css.matchAll(/([a-z-]+):([^;]+);/g)].map(([, name, value]) => [
        name.replace(/-./g, (c) => c[1].toUpperCase()),
        value,
      ]),
    ),
    texts,
  );
  const entries = encodePropsStyles({ style }) as Map<number, { value: number; unit: number }>;
  const number = entries.get(STYLE_KEY.flex)?.value;
  if (number !== undefined)
    flexNumber(number).forEach((value, i) => (out[longhands[i]] = cssText(longhands[i], value)));
  for (const name of longhands) {
    const entry = entries.get(STYLE_KEY[name]);
    if (!entry) continue;
    const { value, unit } = entry;
    // A factor is a plain number, and `auto` has the value 0 in its slot. Anything else is no value that core has.
    const known = name === 'flexBasis' ? (unit === UNIT_AUTO ? value === 0 : unit in flexUnits) : unit === UNIT_POINT;
    if (!known) out[name] = `value ${value} with unit ${unit}`;
    else if (unit === UNIT_AUTO) out[name] = 'auto';
    else out[name] = `${value}${name === 'flexBasis' ? flexUnits[unit] : ''}`;
  }
  return out;
}
/** The three values of a number: grow, shrink and basis. It is no CSS text, so CSS does not say what it means. */
const flexNumber = (n: number) => (n > 0 ? [n, 1, 0] : [0, n < 0 ? 1 : 0, 'auto']);
const boxSides = (box: string) => ['Top', 'Right', 'Bottom', 'Left'].map((side) => box + side);
type Trace = readonly Observation[];
const defaults = { display: 'flex', flexDirection: 'column' };
const dp = fc.integer({ min: 1, max: 500 });
const campaign = { fixedSeeds: [20261210], runs: 100, bases: 2 };
const contract = 'BakeNative style contract, packages/core/src/style.d.ts and style.test.ts';

// Site bounds protect short circuits in property checks, spacing and sheet conversion.
// They count instrumented operations on the same history, never elapsed time.
// Each named input shape is also in the random grammar. Keep its generated dimensions.
function shapes<T extends { shape: string }>(arbitrary: fc.Arbitrary<T>, states: string[]) {
  return {
    ...campaign,
    arbitrary,
    states,
    constructed: states.map((name) => ({ name, enters: [name], build: (h: T) => ({ ...h, shape: name }) })),
  };
}
const reached = ({ shape }: { shape: string }) => [shape];
function capture(call: () => unknown) {
  try {
    return call();
  } catch (error) {
    return { error: String(error) };
  }
}
function check(law: string) {
  return (_: unknown, trace: Trace, expected: unknown) =>
    differs('return', law, trace, [{ checkpoint: 'return', value: expected }]) ?? pass;
}
function calibration(law: string, constructed: string, name: string, change: (v: Style) => Style) {
  return [
    {
      name,
      law,
      history: { constructed },
      corrupt: (trace: Trace) => trace.map(({ checkpoint, value }) => ({ checkpoint, value: change(value as Style) })),
    },
  ];
}

// Use the last writer of each key independently. Only longhands have a lower bound
// on the writer's position. A later explicit longhand still wins after that bound.
const mergeShapes = ['reset', 'override', 'simultaneous', 'text', 'nonfinite', 'no shorthand', 'empty'];
const mergeInputs = fc.record({
  shape: fc.constantFrom(...mergeShapes),
  n: dp,
  flex: fc.constantFrom(-1, 0, 2.5),
  extra: fc.array(fc.record({ width: dp, flexGrow: dp }), { maxLength: 6 }),
});
oracleProperty({
  id: 'style-composition',
  owns: ['packages/core/src/style.js'],
  law: {
    statement: 'For every composition, the last writer wins except longhands preceding a finite flex number.',
    authority:
      contract +
      ', packages/react/src/primitives.test.ts (nested RN style array); Decision by Audit on #763, 2026-12-24 (a text can be invalid, and then sets nothing)',
    limits: 'Plain styles nested up to four levels, including falsy parts and nonfinite unchecked flex.',
  },
  histories: shapes(mergeInputs, mergeShapes),
  reached,
  resolve({ shape, n, flex, extra }) {
    const base = { flexGrow: n, flexShrink: n + 1, flexBasis: n + 2, width: n };
    const end = { width: n + 3, flex };
    const parts: Style[] = shape === 'empty' ? [] : [base, ...extra];
    if (shape === 'override') parts.push({ ...end, flexGrow: 0, flexBasis: '30%' }, { flexShrink: n });
    if (shape === 'reset') parts.push(end);
    if (shape === 'simultaneous') parts.push({ ...end, flexGrow: n, flexShrink: n, flexBasis: 0 });
    if (shape === 'text') parts.push({ flex: `${n} 1 0%` });
    if (shape === 'nonfinite') parts.push({ flex: Infinity });
    return { shape, parts };
  },
  model({ parts }) {
    const reset = parts.findLastIndex((s) => Number.isFinite(s.flex));
    const flat: Style = {};
    // A reset ends the lifetime of absent longhands. A flex name stands where it was declared last,
    // because its place decides which one wins. Any other name keeps its first place.
    const place = (key: string) => {
      const last = parts.findLastIndex((s) => Object.hasOwn(s, key));
      const first = parts.findIndex((s) => Object.hasOwn(s, key));
      return key === 'flex' || longhands.includes(key) ? last : first;
    };
    parts.forEach((s: Style, at: number) => {
      for (const key of Object.keys(s)) {
        const i = parts.findLastIndex((part) => Object.hasOwn(part, key));
        if (place(key) === at && (!longhands.includes(key) || i >= reset)) flat[key] = parts[i][key];
      }
    });
    const fill = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
    const nestedKeys = Object.keys(flat);
    return {
      flat,
      nested: flat,
      keys: Object.keys(flat),
      nestedKeys,
      composed: true,
      ignored: true,
      fill,
      aliases: true,
      hairline: 0.5,
    };
  },
  driver({ parts }, observe) {
    observe(
      'return',
      capture(() => {
        const { StyleSheet: s, flatten } = engine(false);
        const a = parts.slice(0, 1);
        const b = [false, null, undefined, 0, '', [parts.slice(1)]] as const;
        const pair = s.compose(a, b);
        const ignored = [false, null, undefined, 0, ''] as const;
        return {
          flat: flatten(parts),
          nested: s.flatten(pair),
          keys: Object.keys(flatten(parts)),
          nestedKeys: Object.keys(s.flatten(pair) ?? {}),
          composed: Array.isArray(pair) && pair[0] === a && pair[1] === b && pair.length === 2,
          ignored: ignored.every((x) => s.compose(a, x) === a && s.compose(x, b) === b && flatten(x) === undefined),
          fill: s.absoluteFill,
          aliases:
            Object.isFrozen(s.absoluteFill) &&
            'ABSOLUTE_FILL_OBJECT' in api &&
            s.absoluteFillObject === api.ABSOLUTE_FILL_OBJECT &&
            s.absoluteFill === s.absoluteFillObject,
          hairline: s.hairlineWidth,
        };
      }),
    );
  },
  check: check('composition'),
  calibrations: calibration('composition', 'reset', 'keeps stale grow', (v) => ({
    ...v,
    nested: { ...(v.nested as Style), flexGrow: 9 },
  })),
});

const edges = ['Top', 'Right', 'Bottom', 'Left'];
const spacingShapes = [
  'sparse',
  'all',
  'axes',
  'edges',
  'mixed',
  'auto',
  'sides',
  'sides and axis',
  'sides of a var()',
  'sides far apart',
];
const spacingInputs = fc.record({
  shape: fc.constantFrom(...spacingShapes),
  sides: fc.array(fc.constantFrom<string>('0', '8px', '1rem', '25%', 'calc(1px + (2 * 3px))'), {
    minLength: 1,
    maxLength: 4,
  }),
  n: dp,
  order: fc.shuffledSubarray([0, 1, 2, 3, 4, 5, 6], { minLength: 7 }),
});
oracleProperty({
  id: 'style-spacing',
  owns: ['packages/core/src/style.js', 'packages/core/src/style-order.js'],
  law: {
    statement:
      'For every style, a later declaration wins over an earlier one that sets the same side, whether either is a shorthand or a longhand; an array counts as its entries one after another.',
    authority: 'CSS Cascade 5, order of appearance, and CSSOM; Decision by Audit on Issue #584, 2026-12-23',
    limits:
      'Margin and padding: physical edges, dp, percentages, margin auto and text of one to four sides, without logical writing modes.',
  },
  work: { ratio: 1.07 },
  histories: shapes(spacingInputs, spacingShapes),
  reached,
  resolve({ shape, n, order, sides }) {
    const text = shape.startsWith('sides');
    const apart = shape === 'sides far apart';
    if (apart) sides = [...sides, '2px'].slice(-4);
    const entries: [string, unknown][] = [];
    for (const prefix of ['margin', 'padding']) {
      const values = [prefix === 'margin' ? -n : n, n + 1, n + '%', 0, n + 2, '.5%', n + 3];
      if (shape === 'auto' && prefix === 'margin') values[1] = 'auto';
      if (text) values[0] = shape === 'sides of a var()' ? `var(--${prefix})` : sides.join(apart ? '  \n' : ' ');
      for (const i of order) {
        if ((shape === 'sparse' && i !== 4) || (text && shape !== 'sides and axis' && i > 0)) continue;
        if (shape === 'sides and axis' && i > 1) continue;
        if ((shape === 'all' && i > 0) || (shape === 'axes' && i > 2) || (shape === 'edges' && i < 3)) continue;
        if ((shape === 'mixed' || shape === 'auto') && i > 4) continue;
        entries.push([prefix + ['', 'Horizontal', 'Vertical', ...edges][i], values[i]]);
      }
    }
    return { shape, entries, sides: text && shape !== 'sides of a var()' ? sides : null };
  },
  model({ entries, sides }) {
    const names: Record<string, string[]> = { '': edges, Horizontal: ['Left', 'Right'], Vertical: ['Top', 'Bottom'] };
    const written = (list: [string, unknown][]) => {
      const out: Style = {};
      for (const [name, value] of list) {
        const [, prefix, suffix] = /^(margin|padding)(.*)$/.exec(name)!;
        // Nothing here knows how many sides a var() holds, so it stays whole.
        if (String(value).startsWith('var(')) out[name] = value;
        else if (sides && suffix === '') {
          // A side that is left out repeats the opposite one, and the right one repeats the top.
          const [top, right = top, bottom = top, left = right] = sides;
          [top, right, bottom, left].forEach((side, i) => (out[prefix + edges[i]] = side));
        } else for (const edge of names[suffix] ?? [suffix]) out[prefix + edge] = value;
      }
      return out;
    };
    const forward = shown(written(entries));
    const backward = shown(written([...entries].reverse()));
    return { forward, backward, array: forward, split: forward, octane: forward, 'octane backward': backward };
  },
  driver({ entries }, observe) {
    observe(
      'return',
      capture(() => {
        const { hostStyle, styleKind } = engine(true);
        const kind = styleKind('View');
        const half = entries.length >> 1;
        return {
          forward: shown(hostStyle(kind, Object.fromEntries(entries))),
          backward: shown(hostStyle(kind, Object.fromEntries([...entries].reverse()))),
          array: shown(
            hostStyle(
              kind,
              entries.map((entry) => Object.fromEntries([entry])),
            ),
          ),
          octane: shown(octaneStyle(Object.fromEntries(entries))),
          'octane backward': shown(octaneStyle(Object.fromEntries([...entries].reverse()))),
          split: shown(
            hostStyle(kind, [Object.fromEntries(entries.slice(0, half)), Object.fromEntries(entries.slice(half))]),
          ),
        };
      }),
    );
  },
  check: check('spacing'),
  calibrations: calibration(
    'spacing',
    'mixed',
    'the older order: an explicit edge stays over a later shorthand',
    (v) => ({
      ...v,
      forward: { ...(v.forward as Style), paddingTop: 0 },
      backward: { ...(v.backward as Style), paddingTop: 0 },
    }),
  ),
});

// What CSS Flexbox 7.1.1 says each text stands for: grow, shrink, basis.
const whole = (text: string): [string, Style] => [text, { flex: text }];
const flexTexts: Record<string, (n: number) => [string, Style]> = {
  three: (n) => [`${n} 2 25%`, { flexGrow: n, flexShrink: 2, flexBasis: '25%' }],
  factors: (n) => [`${n} 3`, { flexGrow: n, flexShrink: 3, flexBasis: '0%' }],
  'grow and basis': (n) => [` ${n}  12px `, { flexGrow: n, flexShrink: 1, flexBasis: '12px' }],
  'basis first': (n) => [`auto ${n} 0`, { flexGrow: n, flexShrink: 0, flexBasis: 'auto' }],
  'zero basis': (n) => [`${n} 1 0`, { flexGrow: n, flexShrink: 1, flexBasis: 0 }],
  grow: (n) => [`${n}`, { flexGrow: n, flexShrink: 1, flexBasis: '0%' }],
  basis: (n) => [`${n}rem`, { flexGrow: 1, flexShrink: 1, flexBasis: `${n}rem` }],
  auto: () => ['auto', { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' }],
  none: () => ['none', { flexGrow: 0, flexShrink: 0, flexBasis: 'auto' }],
  initial: () => ['initial', { flexGrow: 0, flexShrink: 1, flexBasis: 'auto' }],
  inherit: () => ['inherit', { flexGrow: 'inherit', flexShrink: 'inherit', flexBasis: 'inherit' }],
  'zero grow': () => ['0', { flexGrow: 0, flexShrink: 1, flexBasis: '0%' }],
  signed: (n) => [`+${n} +2`, { flexGrow: n, flexShrink: 2, flexBasis: '0%' }],
  // No grammar has a negative factor or basis: the whole text sets nothing.
  'negative grow': (n) => [`-${n}`, {}],
  'negative factor': (n) => [`-${n} 1`, {}],
  'negative shrink': (n) => [`${n} -1 0%`, {}],
  'negative basis': (n) => [`${n} 1 -${n}px`, {}],
  // Only 0 is a length without a unit.
  'unitless basis': (n) => [`1 1 ${n}`, {}],
  // CSS has no hexadecimal number, and a digit stands after the dot.
  'hexadecimal basis': (n) => [`1 1 0x${n}px`, {}],
  'open dot basis': (n) => [`1 1 ${n}.px`, {}],
  'exponent factor': (n) => [`${n} 1e1`, { flexGrow: n, flexShrink: 10, flexBasis: '0%' }],
  function: (n) => whole(`${n} 1 calc(1px + 2px)`),
  exponent: (n) => whole(`${n} 1 1e2px`),
};
const flexShapes = [
  'positive',
  'zero',
  'negative',
  'longhands',
  'longhands first',
  'text',
  'text and longhand',
  'longhand and text',
  'no flex',
];
// The forms of a text that each need a history of their own.
const flexForms = [
  'auto',
  'none',
  'initial',
  'zero basis',
  'function',
  'exponent',
  'grow',
  'factors',
  'zero grow',
  'negative factor',
  'negative basis',
  'unitless basis',
  'hexadecimal basis',
  'open dot basis',
  'exponent factor',
];
flexShapes.push(...flexForms.map((form) => `text ${form}`));
oracleProperty({
  id: 'style-flex',
  owns: ['packages/core/src/style.js', 'packages/core/src/signal/inline-style-contract.js#parseFlexShorthand'],
  law: {
    statement:
      'For every supported flex shorthand, the grow, shrink and basis triple respects later overrides and defaults.',
    authority:
      contract +
      ', CSS Flexbox 7.1.1 (what a text stands for), CSS Values 4 (numbers and lengths), packages/react/src/primitives.test.ts (flex column defaults)',
    limits:
      'Defaults supplied by styleKind, before layout. In both builds, web and native, of the React path, and in the native encoder. A number has the basis 0px and a text without a basis 0%, which differ in Chromium too. Issue #864 is a known gap of native layout: with min-height 0 it does not tell them apart in a column without a height.',
  },
  work: { ratio: 1.01 },
  histories: shapes(
    fc.record({ shape: fc.constantFrom(...flexShapes), form: fc.constantFrom(...Object.keys(flexTexts)), n: dp }),
    flexShapes,
  ),
  reached,
  resolve({ shape, form, n }) {
    form = flexForms.find((one) => shape === `text ${one}`) ?? form;
    // style-shorthand-beside has a longhand next to a text that stays whole.
    if (/longhand/.test(shape) && flexTexts[form](n)[1].flex) form = 'three';
    const flex = shape === 'negative' ? -1 : shape === 'zero' ? 0 : n / 4;
    const text = /\btext\b/.test(shape) ? flexTexts[form](n)[0] : undefined;
    const part = { flexShrink: n + 1 };
    const all = { flexGrow: 0, flexShrink: n + 1, flexBasis: '25%' };
    const earlier: Style = shape === 'longhands first' ? all : shape === 'longhand and text' ? part : {};
    const overrides: Style = shape === 'longhands' ? all : shape === 'text and longhand' ? part : {};
    return { shape, form, n, text, flex: shape === 'no flex' ? undefined : (text ?? flex), earlier, overrides };
  },
  model({ text, form, n, flex, earlier, overrides }) {
    if (text !== undefined) {
      const parts = shown(flexTexts[form](n)[1]);
      const own = shown({ ...earlier, ...parts, ...overrides });
      // Core gets numbers, not the way they were written.
      const core = Object.fromEntries(
        Object.entries(own).map(([name, value]) => [name, String(value).replace(/^\d+e\d+/, (e) => `${Number(e)}`)]),
      );
      return {
        host: { ...defaults, ...own },
        native: { ...defaults, ...core },
        plain: core,
        octane: own,
        // The place of a declaration decides what wins, so the later one stands behind.
        last: [defaults, earlier, parts, overrides].flatMap(Object.keys).at(-1),
        absent: defaults,
        falsy: defaults,
        original: defaults,
        replaced: Object.keys(parts).length === 0 ? '9' : parts.flexShrink,
      };
    }
    const triple = flex === undefined ? [] : flex === -1 ? [0, 1, 'auto'] : flex === 0 ? [0, 0, 'auto'] : [flex, 1, 0];
    const octane = shown({ ...Object.fromEntries(triple.map((v, i) => [longhands[i], v])), ...overrides });
    const host = { ...defaults, ...octane };
    const last = Object.keys(host).at(-1);
    return {
      host,
      native: host,
      plain: octane,
      octane,
      last,
      absent: defaults,
      falsy: defaults,
      original: defaults,
      replaced: flex === undefined ? '9' : `${triple[1]}`,
    };
  },
  driver({ text, form, n, flex, earlier, overrides }, observe) {
    observe(
      'return',
      capture(() => {
        const { hostStyle, styleKind } = engine(true);
        const original = { ...defaults };
        const kind = styleKind('View', original);
        const texts = text === undefined ? {} : { [text]: flexTexts[form](n)[1] };
        const host = shown(hostStyle(kind, { ...earlier, flex, ...overrides }), texts);
        const app = onTarget('ios', () => engine(false));
        const native = app.hostStyle(app.styleKind('View', original), { ...earlier, flex, ...overrides });
        const inFlex = ([name]: [string, unknown]) => name === 'flex' || longhands.includes(name);
        const [parts, rest] = [true, false].map((is) =>
          Object.fromEntries(Object.entries(native ?? {}).filter((entry) => inFlex(entry) === is)),
        );
        return {
          host,
          native: { ...rest, ...inCore(parts, texts) },
          // A style that no view component has read.
          plain: inCore({ ...earlier, ...(flex === undefined ? {} : { flex }), ...overrides }, texts),
          octane: shown(octaneStyle({ ...earlier, flex, ...overrides }), texts),
          last: Object.keys(host).at(-1),
          replaced: shown(hostStyle(styleKind('View', { flexShrink: 9 }), { flex }), texts).flexShrink,
          absent: hostStyle(kind, null),
          falsy: hostStyle(kind, false),
          original,
        };
      }),
    );
  },
  check: check('flex'),
  calibrations: [
    ...calibration('flex', 'zero', 'zero still shrinks', (v) => ({
      ...v,
      host: { ...(v.host as Style), flexShrink: '1' },
    })),
    ...calibration('flex', 'text factors', 'the factors of a text get the basis of a number', (v) => ({
      ...v,
      native: { ...(v.native as Style), flexBasis: '0px' },
    })),
  ],
});

// Vary a sheet independently from the patch. The fresh object has never been
// registered, so even repeated conversions cannot find it in a sheet cache.
const patches = [
  'one',
  'many',
  'offset',
  'clear',
  'zero sign',
  'spacing',
  'flex',
  'shadow',
  'text',
  'decoration',
  'ignored',
  'nested',
  'falsy',
  'unsheeted',
  'limit',
  'nested patch',
  'triple',
  'empty patch',
  'css text',
  'overlap',
  'overlap in base',
  'custom property',
  'custom property in base',
];
const patchInputs = fc.record({ shape: fc.constantFrom(...patches), n: dp, warm: fc.boolean() });
oracleProperty({
  id: 'style-cache',
  owns: ['packages/core/src/style.js'],
  law: {
    statement:
      'For every sheet patch the immutable base stays intact and every cached result matches fresh conversion.',
    authority: contract + ', packages/core/src/direct-style.js (single-property overlays)',
    limits: 'One engine per history, up to 513 distinct values per property. No GC or timing claims.',
  },
  work: { ratio: 1 },
  histories: shapes(patchInputs, patches),
  reached,
  resolve({ shape, n, warm }) {
    const choices: Record<string, Style> = {
      one: { left: n },
      many: { left: n, width: n + 3, opacity: 0.25 },
      offset: { shadowOffset: { width: n, height: -n } },
      clear: { width: undefined },
      'zero sign': { left: -0 },
      spacing: { margin: n },
      flex: { flex: 0 },
      shadow: { shadowOpacity: 0.5 },
      text: { fontSize: n, fontFamily: 'System', textAlign: 'auto' },
      decoration: { textDecorationLine: 'underline', fontFamily: 'Serif', textAlign: 'right' },
      ignored: { constructor: n, color: 'blue', top: {} },
      nested: { height: n },
      'nested patch': { height: n },
      triple: { height: n },
      'empty patch': {},
      'css text': { fontSize: '24px', lineHeight: '1.5' },
      overlap: { borderRadius: n },
      'overlap in base': { borderRadius: n, borderTopLeftRadius: n + 1 },
      'custom property': { '--gap': n },
      'custom property in base': { '--gap': `${n}px`, left: n },
      falsy: {},
      unsheeted: { top: n },
      limit: { left: n },
    };
    return {
      shape,
      n,
      warm,
      patch: choices[shape],
      base: {
        width: n + 1,
        shadowRadius: n,
        flexGrow: n,
        ...(shape.startsWith('overlap') && { borderTopLeftRadius: n + 2 }),
        ...(shape === 'custom property in base' && { '--gap': '1px', '--accent': 'red' }),
      },
    };
  },
  model: () => ({ registered: true, frozen: true, stable: true, clean: true, matches: true, isolated: true }),
  driver({ shape, base, patch, n, warm }, observe) {
    observe(
      'return',
      capture(() => {
        const { StyleSheet, hostStyle, styleKind, flatten } = engine(false);
        const styles = { base: { ...base } };
        const sheet = StyleSheet.create(styles);
        const name = shape === 'ignored' ? 'View' : 'Text';
        const kind = styleKind(name, defaults);
        const first = sheet.base;
        const read = (p: Style) => hostStyle(kind, [first, p]);
        if (warm) hostStyle(kind, first);
        if (shape === 'zero sign') read({ left: 0 });
        let stable = true;
        if (shape === 'limit') {
          const values = Array.from({ length: 513 }, (_, i) => read({ left: n + i }));
          stable = values.every((v, i) => v?.left === n + i && (v === read({ left: n + i })) === i < 512);
        }
        const pair =
          shape === 'nested patch'
            ? [first, [patch]]
            : shape === 'triple'
              ? [first, patch, { top: n }]
              : shape === 'nested'
                ? [[first], [patch]]
                : shape === 'unsheeted'
                  ? [{ ...base }, patch]
                  : shape === 'falsy'
                    ? [first, false as const]
                    : [first, patch];
        const actual = hostStyle(kind, pair);
        const repeat = hostStyle(kind, pair);
        const fresh = hostStyle(kind, flatten(pair));
        const cached = hostStyle(kind, first);
        const other = hostStyle(styleKind(name, { display: 'none' }), first);
        return {
          registered: sheet === styles && Object.isFrozen(first),
          frozen: Object.isFrozen(cached) && cached === hostStyle(kind, first),
          stable:
            stable &&
            (shape !== 'one' || (actual === repeat && Object.isFrozen(actual) && !getStyleOverlay(actual))) &&
            (shape !== 'empty patch' || actual === cached) &&
            (shape !== 'falsy' || (actual === cached && hostStyle(kind, [null, first]) === cached)),
          clean: isDeepStrictEqual(cached, hostStyle(kind, { ...base })),
          matches: isDeepStrictEqual(actual, fresh) && isDeepStrictEqual(repeat, fresh),
          isolated: other?.display === 'none' && cached?.display === 'flex',
        };
      }),
    );
  },
  check: check('cache purity'),
  calibrations: calibration('cache purity', 'offset', 'drops an object patch', (v) => ({ ...v, matches: false })),
});

// These are negative generators for the types in style.d.ts. A rejected value
// must identify its key whether it arrives alone, inside an array or in create.
const invalid: Record<string, unknown[]> = {
  constructor: [null, 1],
  ['__proto__']: [null, 1, {}],
  toString: ['red'],
  madeUp: [undefined, 42],
  // A custom property is a supported name (CSS Variables 1), and its value is one CSS text.
  '--accent': ['rgb(1', '', ' ', 'a;b', NaN, true, {}, []],
  '-accent': ['red', 1],
  width: [NaN, Infinity, {}, false],
  minHeight: [{}, true],
  padding: ['auto', '-1%'],
  margin: ['1px 1px 1px 1px 1px', NaN, false],
  top: ['1px 2px', Infinity, {}],
  gap: ['1px 2px 3px', NaN, Infinity],
  letterSpacing: ['wide', NaN, Infinity],
  flex: [-2, -0.1, 'wide', '-1', NaN],
  opacity: ['half', NaN, {}],
  shadowOpacity: [2, -1, '0.5', 'half', NaN],
  shadowRadius: [-1, '1rem', NaN],
  elevation: [-3, '3', NaN],
  zIndex: [0.2, '0.2', NaN],
  aspectRatio: ['16 : 9', '-1', NaN],
  fontWeight: [0, 1001, 'heavy', [100], '100x'],
  fontFamily: ['', '  ', 'bad;', 9],
  color: [12, '#ggg', '#abcde', 'notacolor', 'rgb(1,2)'],
  textDecorationLine: ['strike', 'line-through strike'],
  display: ['table', 'blocky'],
  // React Native's list of transforms is not a CSS value.
  transform: ['skew(2deg)', 'translate(2px) bad', [], [{ translateX: 2 }], {}, 2],
  shadowOffset: [
    1,
    [],
    Object.assign([], { width: 1, height: 2 }),
    Object.assign(() => 0, { width: 1, height: 2 }),
    {},
    { width: 1 },
    { height: 1 },
    { width: '1', height: 0 },
    { width: NaN, height: 1 },
    { width: 0, height: '1' },
    { width: 0, height: Infinity },
  ],
};
const badShapes = [...Object.keys(invalid), 'engine property', 'other name', 'nonplain'];
const components = ['View', 'Text', 'TextInput'];

// The lengths of the supported CSS subset, from the value definitions of the specifications. `words` are
// the keywords, `percent` and `negative` say which numbers the definition allows (`<length [0,∞]>` has no
// negative one), and `plain` that a number without a unit is a value of its own.
interface Lengths {
  css: string;
  words: string[];
  percent?: boolean;
  negative?: boolean;
  plain?: boolean;
}
const nonNegative = (css: string, ...words: string[]): Lengths => ({ css, words, percent: true });
const anySign = (css: string, ...words: string[]): Lengths => ({ css, words, percent: true, negative: true });
const lengths: Record<string, Lengths> = {
  width: nonNegative('width', 'auto'),
  height: nonNegative('height', 'auto'),
  flexBasis: nonNegative('flex-basis', 'auto'),
  minWidth: nonNegative('min-width', 'auto'),
  minHeight: nonNegative('min-height', 'auto'),
  maxWidth: nonNegative('max-width', 'none'),
  maxHeight: nonNegative('max-height', 'none'),
  padding: nonNegative('padding'),
  paddingHorizontal: nonNegative('padding-left'),
  paddingTop: nonNegative('padding-top'),
  margin: anySign('margin', 'auto'),
  marginVertical: anySign('margin-top', 'auto'),
  marginLeft: anySign('margin-left', 'auto'),
  top: anySign('top', 'auto'),
  left: anySign('left', 'auto'),
  gap: nonNegative('gap', 'normal'),
  rowGap: nonNegative('row-gap', 'normal'),
  borderRadius: nonNegative('border-radius'),
  borderTopLeftRadius: nonNegative('border-top-left-radius'),
  borderWidth: { css: 'border-width', words: [] },
  borderTopWidth: { css: 'border-top-width', words: [] },
  fontSize: nonNegative('font-size'),
  letterSpacing: anySign('letter-spacing', 'normal'),
  lineHeight: { ...nonNegative('line-height', 'normal'), plain: true },
};
const units = ['px', 'rem', 'em', 'vh', 'vw', 'dvh', 'vmin', '%'];
const noUnits = ['', 'foo', ' px', 'cqw', 'pxx'];
const words = ['auto', 'none', 'normal', 'wide'];
type Candidate = { value: number | string; amount?: number; unit?: string; word?: string };
function candidates(size: number): Candidate[] {
  return [
    // The examples of the maintainers' decision (#746), in every history.
    { value: '120', amount: 120, unit: '' },
    { value: '12foo', amount: 12, unit: 'foo' },
    { value: -8, amount: -8 },
    { value: '120px', amount: 120, unit: 'px' },
    ...[size, -size].flatMap((amount) => [
      { value: amount, amount },
      ...[...units, ...noUnits].map((unit) => ({ value: `${amount}${unit}`, amount, unit })),
    ]),
    ...words.map((word) => ({ value: word, word })),
  ];
}
function supported({ words: keywords, percent, negative, plain }: Lengths, { amount, unit, word }: Candidate) {
  if (word !== undefined) return keywords.includes(word);
  if (amount === undefined || (amount < 0 && !negative)) return false;
  if (unit === undefined) return true; // a number is dp
  if (unit === '') return plain === true;
  return unit === '%' ? percent === true : units.includes(unit);
}

/** The CSS checker of the native hosts, as `__bn.lintInlineStyle` gives it to a development bundle. */
const checker = nativeTool('bake-css-lint');
const checked = new Map<string, string | null>();
/** The properties of the CSS engine, as the engine lists them, under their name in a style object. */
const engineProps = new Map<string, string>(
  (JSON.parse(execFileSync(checker, ['--supported-features'], { encoding: 'utf8' })).properties as string[])
    // Outside the subset, though a stylesheet does not refuse them yet.
    .filter((css) => !css.startsWith('container'))
    .map((css) => [css.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()), css]),
);
const isEngineProp = (name: string) => engineProps.has(name);
/** CSS properties that the support list refuses, names outside CSS, and each engine property with a letter more. */
const otherNames = [
  ...['maskImage', 'verticalAlign', 'userSelect', 'textDecorationColor', 'containerType', 'container', 'float'],
  ...['backfaceVisibility', 'writingDirection', 'resizeMode', 'translateX'],
  ...[...engineProps.keys()].map((name) => name + 'x'),
];
/** A value of every property. The checks do not take `unset` for these two, although CSS does. */
const anyValue = (name: string) => (name === 'transitionProperty' || name === 'transform' ? 'none' : 'unset');
const declaration = (css: string) => css.replaceAll(/\s*([:;])\s*/g, '$1').replace(/;$/, '');
function lintAll(styles: string[]) {
  const input = styles.map((css, i) => ({ file: String(i), line: 1, css: `x { ${css} }` }));
  const found: { file: string; message: string }[] = JSON.parse(
    execFileSync(checker, { input: JSON.stringify(input), encoding: 'utf8' }),
  );
  for (const css of styles) checked.set(css, null);
  for (const { file, message } of found) checked.set(styles[Number(file)], message);
}
const sizes = [0.5, 8, 120];
// One run of the checker for every declaration the histories can write.
lintAll([...engineProps].map(([name, css]) => `${css}:${anyValue(name)}`));
lintAll(
  Object.values(lengths).flatMap(({ css }) =>
    sizes.flatMap((size) =>
      candidates(size).map(({ value }) => `${css}:${typeof value === 'number' ? `${value}px` : value}`),
    ),
  ),
);
function onHost<T>(run: () => T) {
  const globals = globalThis as Style;
  const old = Object.getOwnPropertyDescriptor(globals, '__bn');
  try {
    globals.__bn = {
      lintInlineStyle(css: string) {
        const text = declaration(css);
        if (!checked.has(text)) lintAll([text]);
        return checked.get(text);
      },
    };
    return run();
  } finally {
    if (old) Object.defineProperty(globals, '__bn', old);
    else delete globals.__bn;
  }
}
function accepts(call: () => unknown) {
  try {
    call();
    return true;
  } catch {
    return false;
  }
}
function rejection(call: () => unknown, key: string) {
  try {
    call();
    return false;
  } catch (error) {
    return (
      error instanceof Error &&
      error.name === 'Error' &&
      error.message.includes(key) &&
      !error.message.includes('Use undefined')
    );
  }
}
oracleProperty({
  id: 'style-checked',
  owns: ['packages/core/src/style.js'],
  law: {
    statement:
      'For every property of the CSS engine, a checked style of a View, a Text and a TextInput takes it; for every other key and every unsupported value, it rejects the declaration.',
    authority:
      'Decision by Audit, 2026-12-26, approval of the plan (a style takes what a class takes), with ' + contract,
    limits:
      'One value for each property, and malformed neighbors of supported styles. No guarantee on exact diagnostic prose.',
  },
  work: { ratio: 1 },
  histories: shapes(fc.record({ shape: fc.constantFrom(...badShapes), n: dp }), badShapes),
  reached,
  model: () => ({ direct: true, nested: true, create: true, validation: true }),
  driver({ shape, n }: { shape: string; n: number }, observe) {
    observe(
      'return',
      capture(() => {
        const { StyleSheet, styleKind, hostStyle, validateStyleProperty } = engine(true);
        const names = shape === 'engine property' ? [...engineProps.keys()] : shape === 'other name' ? otherNames : [];
        const entries: [string, unknown][] = names.length
          ? names.map((name) => [name, anyValue(name)])
          : shape === 'nonplain'
            ? [
                ['plain object', n],
                ['plain object', new Date(n)],
              ]
            : invalid[shape].map((v) => [shape, v]);
        // Whether each API does what the law says about the declaration.
        const right = isEngineProp(names[0]) ? accepts : rejection;
        const kinds = components.map((name) => styleKind(name));
        const checks = entries.map(([key, value]) =>
          onHost(() => {
            const one = shape === 'nonplain' ? value : { [key]: value };
            return {
              direct: kinds.every((kind) => right(() => hostStyle(kind, one), key)),
              nested: kinds.every((kind) => right(() => hostStyle(kind, [{ width: n }, [one]]), key)),
              create: right(() => StyleSheet.create({ one } as Record<string, Style>), key),
              validation: shape === 'nonplain' || right(() => validateStyleProperty(key, value), key),
            };
          }),
        );
        return Object.fromEntries(Object.keys(checks[0]).map((k) => [k, checks.every((c) => c[k as keyof typeof c])]));
      }),
    );
  },
  check: check('checked rejection'),
  calibrations: [
    ...calibration('checked rejection', 'constructor', 'accepts prototype key', (v) => ({ ...v, validation: false })),
    ...calibration('checked rejection', 'engine property', 'refuses color on a View', (v) => ({
      ...v,
      direct: false,
      nested: false,
    })),
  ],
});

const lengthShapes = Object.keys(lengths);
/** The candidates an API takes, by their text. A refusal must be an error that names the key. */
function taken(all: Candidate[], key: string, call: (value: unknown) => unknown) {
  return all
    .filter(({ value }) => {
      try {
        call(value);
        return true;
      } catch (error) {
        if (error instanceof Error && error.message.includes(key)) return false;
        throw error;
      }
    })
    .map(({ value }) => JSON.stringify(value));
}
const wronglyTaken = (value: unknown) =>
  calibration('checked lengths', 'width', `takes width ${JSON.stringify(value)}`, (v) => ({
    ...v,
    direct: [...(v.direct as string[]), JSON.stringify(value)],
  }));
oracleProperty({
  id: 'style-checked-lengths',
  owns: ['packages/core/src/style.js'],
  law: {
    statement:
      'For every property of the CSS engine, a checked style of a View, a Text and a TextInput takes it; for every other key and every unsupported value, it rejects the declaration.',
    authority: 'issue #746 (one set of values, from the CSS check), CSS Values 4, Sizing 3, Box 4, Align 3 and Text 3',
    limits: 'Numbers, one length or one keyword per property, on a native host with its CSS checker.',
  },
  work: { ratio: 1 },
  histories: shapes(
    fc.record({ shape: fc.constantFrom(...lengthShapes), size: fc.constantFrom(...sizes) }),
    lengthShapes,
  ),
  reached,
  resolve: ({ shape, size }) => ({ shape, all: candidates(size) }),
  model({ shape, all }) {
    const direct = all.filter((one) => supported(lengths[shape], one)).map(({ value }) => JSON.stringify(value));
    return { direct, nested: direct, create: direct, validation: direct };
  },
  driver({ shape, all }: { shape: string; all: Candidate[] }, observe) {
    observe(
      'return',
      capture(() =>
        onHost(() => {
          const { StyleSheet, styleKind, hostStyle, validateStyleProperty } = engine(true);
          const kind = styleKind('Text');
          return {
            direct: taken(all, shape, (value) => hostStyle(kind, { [shape]: value })),
            nested: taken(all, shape, (value) => hostStyle(kind, [{ opacity: 1 }, [{ [shape]: value }]])),
            create: taken(all, shape, (value) => StyleSheet.create({ a: { [shape]: value } } as Record<string, Style>)),
            validation: taken(all, shape, (value) => validateStyleProperty(shape, value)),
          };
        }),
      ),
    );
  },
  check: check('checked lengths'),
  calibrations: ['120', '12foo', -8].flatMap(wronglyTaken),
});

// A function can hold several sides or parts, so nothing here knows which one the longhand replaces.
const sidesOf = (box: string) => ['Horizontal', 'Vertical', ...edges].map((side) => box + side);
const shorthands: Record<string, { parts: string[]; texts: string[] }> = {
  margin: { parts: sidesOf('margin'), texts: ['var(--gap)', '1px VAR(--gap)'] },
  padding: { parts: sidesOf('padding'), texts: ['var(--gap)', 'calc(1px + 2px) var(--gap)'] },
  flex: { parts: longhands, texts: ['var(--flex)', '1 1 calc(1px + 2px)'] },
};
const besideShapes = [
  'next to its own',
  'before its own',
  'over a default',
  'next to an unset one',
  'next to another box',
  'alone',
];
oracleProperty({
  id: 'style-shorthand-beside',
  owns: ['packages/core/src/style.js', 'packages/core/src/style-order.js'],
  law: {
    statement:
      'For every margin, padding or flex whose parts a function holds, it stays as written, and a longhand of its own next to it follows the order of the style.',
    authority: 'Decision by Audit on #763, 2026-12-23, with CSS Cascade 5 (order of appearance)',
    limits: 'One longhand in one style object or array, in either order, or a default of the component. On the web.',
  },
  work: { ratio: 1.01 },
  histories: shapes(
    fc.record({
      shape: fc.constantFrom(...besideShapes),
      name: fc.constantFrom(...Object.keys(shorthands)),
      text: fc.nat(1),
      part: fc.nat(5),
      first: fc.boolean(),
      array: fc.boolean(),
    }),
    besideShapes,
  ),
  reached,
  resolve({ shape, name, text, part, first, array }) {
    const { parts, texts } = shorthands[name];
    const own = parts[part % parts.length];
    const longhand = shape === 'next to another box' ? (name === 'margin' ? 'paddingTop' : 'marginTop') : own;
    const entries: [string, unknown][] = [[name, texts[text]]];
    if (shape !== 'alone' && shape !== 'over a default')
      entries.push([longhand, shape === 'next to an unset one' ? undefined : 1]);
    if (shape === 'next to its own' ? false : shape === 'before its own' || !first) entries.reverse();
    // A default stands for one side: an axis is a name of the app.
    const fallback = shape === 'over a default' ? { [parts.at(-1)!]: 1 } : undefined;
    const style = array ? entries.map((entry) => Object.fromEntries([entry])) : Object.fromEntries(entries);
    return { shape, name, longhand, text: texts[text], style, fallback };
  },
  model({ shape, name, longhand, text }) {
    const [, box, axis] = /^(margin|padding)(Horizontal|Vertical)$/.exec(longhand) ?? [];
    const sides = axis ? (axis === 'Vertical' ? ['Top', 'Bottom'] : ['Right', 'Left']).map((s) => box + s) : [longhand];
    // A shorthand that comes later sets every side, so nothing of an earlier one is left.
    const after = shape === 'next to its own' || shape === 'next to another box';
    const one = [[name, text], ...(after ? sides.map((side) => [side, 1]) : [])].map((entry) => entry.join(': '));
    // With two boxes the order says nothing.
    const host = { declarations: shape === 'next to another box' ? one.sort() : one };
    return { react: host, octane: host };
  },
  driver({ shape, name, style, fallback }, observe) {
    observe(
      'return',
      capture(() =>
        onHost(() => {
          const { hostStyle, styleKind } = engine(true);
          // The last step of Octane's web build, which this module is not.
          const onWeb = webSourceOrder<Style>;
          // A property that is present but unset is no declaration, and a comment says nothing in CSS. In front of it
          // a number is text with its unit.
          const read = (host: unknown) => {
            const set = Object.entries(host as Style).filter(([, value]) => value !== undefined);
            // The shorthand covers its own sides before it.
            const at = set.findIndex(([key]) => key === name);
            const all = set.filter(([key], i) => i >= at || !key.startsWith(name));
            const declarations = all.map(
              ([key, value]) => `${key}: ${String(value).replace(/(?:px)?\/\*.*\*\/$/, '')}`,
            );
            return { declarations: shape === 'next to another box' ? declarations.sort() : declarations };
          };
          return {
            react: read(hostStyle(styleKind('View', fallback), style)),
            octane: read(onWeb(octaneStyle(style, fallback))),
          };
        }),
      ),
    );
  },
  check: check('shorthand beside'),
  calibrations: [
    ...calibration(
      'shorthand beside',
      'before its own',
      'the older order: an explicit side beats the shorthand',
      (v) => ({
        ...v,
        react: { declarations: [...(v.react as { declarations: string[] }).declarations, 'paddingTop: 1'] },
      }),
    ),
    ...calibration('shorthand beside', 'next to its own', 'Octane loses the longhand', (v) => ({
      ...v,
      octane: { declarations: (v.octane as { declarations: string[] }).declarations.slice(0, 1) },
    })),
  ],
});

// Build a legal TextStyle by construction. The host fields below are grouped
// by their public representation, independently of the rule registry.
const goodShapes = ['system', 'stack', 'weight', 'transform', 'null prototype', 'unset', 'css text'];
const goodInputs = fc.record({
  shape: fc.constantFrom(...goodShapes),
  n: dp,
  weight: fc.integer({ min: 1, max: 9 }),
  color: fc.constantFrom('RED', '#abc', '#abcd', '#01fEa0', '#980fed77', 'rgb(10, 3, 43)', 'rgba(1, 2, 3, .5)'),
  opacity: fc.constantFrom(0, 0.5, 1),
});
oracleProperty({
  id: 'style-dp',
  owns: ['packages/core/src/style.js'],
  law: {
    statement:
      'For every valid checked style only font size and line height change dp to rem, and host aliases resolve.',
    authority: contract + ', packages/react/src/primitives.release.test.ts (every property that passes through)',
    limits: 'Text and TextInput with supported font, keyword, transform and color forms. No font metrics.',
  },
  work: { ratio: 1.02 },
  histories: shapes(goodInputs, goodShapes),
  reached,
  resolve({ shape, n, weight, color, opacity }) {
    const plain = {
      inset: n + 1,
      top: -n,
      bottom: '-.5%',
      left: 0,
      right: n,
      width: 'auto',
      height: '0%',
      minWidth: 0,
      maxWidth: '50%',
      minHeight: n,
      maxHeight: n,
      aspectRatio: n,
      gap: 0,
      columnGap: n,
      rowGap: n,
      borderWidth: n,
      borderRadius: n,
      borderTopWidth: n,
      borderRightWidth: n,
      borderBottomWidth: n,
      borderLeftWidth: n,
      borderTopLeftRadius: n,
      borderTopRightRadius: n,
      borderBottomRightRadius: n,
      borderBottomLeftRadius: n,
      borderStyle: 'solid',
      borderColor: color,
      borderTopColor: color,
      borderRightColor: color,
      borderBottomColor: color,
      borderLeftColor: color,
      backgroundColor: color,
      position: 'absolute',
      display: 'flex',
      alignContent: 'stretch',
      alignItems: 'baseline',
      alignSelf: 'auto',
      justifyContent: 'space-between',
      flexDirection: 'row',
      flexWrap: 'wrap',
      overflow: 'hidden',
      overflowX: 'scroll',
      overflowY: 'visible',
      pointerEvents: 'none',
      opacity,
      zIndex: -n,
      '--gap': n,
      '--Accent': color,
    };
    if (shape === 'css text') {
      Object.assign(plain, {
        left: 'calc(1px + 2%)',
        width: `${n}px`,
        height: '50vh',
        maxWidth: 'none',
        aspectRatio: '16 / 9',
        gap: '1rem',
        borderRadius: '50%',
        backgroundColor: 'oklch(0.7 0.1 200)',
        position: 'sticky',
        display: 'block',
        alignItems: 'start',
        overflow: 'auto',
        opacity: '50%',
        zIndex: 'auto',
      });
    }
    const css = shape === 'css text';
    const text = {
      color,
      fontWeight:
        shape === 'weight'
          ? weight * 100
          : shape === 'system'
            ? 'bold'
            : shape === 'stack'
              ? 'normal'
              : String(weight * 100),
      letterSpacing: -n,
      fontStyle: 'italic',
      textOverflow: 'ellipsis',
      textTransform: 'uppercase',
      whiteSpace: 'pre-wrap',
    };
    const stack = shape === 'stack';
    const special = {
      fontSize: css ? `${n}px` : n,
      lineHeight: css ? '1.5' : n + 4,
      fontFamily: stack ? "'Mono', 한글" : 'System',
      textAlign: stack ? 'center' : 'auto',
      textDecorationLine:
        ({ system: 'none', weight: 'underline', stack: 'line-through' } as Record<string, string>)[shape] ??
        'underline line-through',
    };
    return { shape, plain, text, special, n, numeric: shape === 'transform' };
  },
  model({ plain, text, special, n, numeric }) {
    const host = {
      ...plain,
      ...text,
      fontSize: typeof special.fontSize === 'string' ? special.fontSize : n * 0.0625 + 'rem',
      lineHeight: typeof special.lineHeight === 'string' ? special.lineHeight : (n + 4) * 0.0625 + 'rem',
      fontFamily: special.fontFamily === 'System' ? 'system-ui' : special.fontFamily,
      textAlign: special.textAlign === 'auto' ? 'start' : special.textAlign,
      textDecoration: special.textDecorationLine,
      transform: numeric ? 'scale(' + n + ')' : 'translate(4px, 8px) rotate(45deg)',
    };
    // The names that this law converts, and the shorthands that a style splits into their longhands.
    const converted = [
      ...Object.keys(special),
      'flex',
      ...['margin', 'padding'].flatMap((box) => [box, ...boxSides(box)]),
    ];
    const passThrough = [...engineProps.keys(), '--gap'].filter((name) => !converted.includes(name));
    return { host, input: host, passThrough, registered: true };
  },
  driver({ shape, plain, text, special, n, numeric }, observe) {
    observe(
      'return',
      capture(() => {
        const { StyleSheet, hostStyle, styleKind, passesThrough } = engine(true);
        const style = Object.assign(shape === 'null prototype' ? Object.create(null) : {}, plain, text, special, {
          transform: numeric ? transform().scale(n) : 'translate(4px, 8px) rotate(45deg)',
        });
        const styles = StyleSheet.create({ style });
        function read(name: string) {
          const host = hostStyle(styleKind(name), styles.style);
          // Where a shorthand stands next to its longhands, each has a comment, and a number has its unit.
          const bare = Object.entries(host ?? {}).map(([key, value]) => {
            const [, own, unit] = /^(.*?)(px)?\/\*.*\*\/$/s.exec(String(value)) ?? [];
            return [key, own === undefined ? value : unit ? Number(own) : own];
          });
          return { ...Object.fromEntries(bare), transform: String(host?.transform) };
        }
        const passThrough = [...engineProps.keys(), '--gap', 'constructor', 'shadowOffset', ...otherNames].filter((k) =>
          components.every((component) => passesThrough(component, k)),
        );
        const host = read('Text');
        const input = read('TextInput');
        if (shape === 'unset') Object.assign(host, hostStyle(styleKind('Text'), { fontSize: null, top: undefined }));
        return { host, input, passThrough, registered: styles.style === style && Object.isFrozen(style) };
      }),
    );
  },
  check: check('dp conversion'),
  calibrations: calibration('dp conversion', 'system', 'font size left as dp', (v) => ({
    ...v,
    host: { ...(v.host as Style), fontSize: 16 },
  })),
});

// A color is generated from channels. Its CSS spelling and its multiplied alpha
// are independent projections of that data. The model never decodes CSS text.
const shadowShapes = [
  'short',
  'short alpha',
  'long',
  'long alpha',
  'rgb',
  'rgba',
  'named',
  'default',
  'opacity only',
  'transparent',
  'opaque',
  'no opacity',
  'flat',
  'x only',
  'y only',
  'blur only',
  'elevation',
];
const shadowInputs = fc.record({
  shape: fc.constantFrom(...shadowShapes),
  n: dp,
  channels: fc.array(fc.integer({ min: 1, max: 14 }), { minLength: 4, maxLength: 4 }),
  opacity: fc.integer({ min: 1, max: 99 }),
});
function onTarget<T>(target: string, run: () => T) {
  const globals = globalThis as Style;
  const old = Object.getOwnPropertyDescriptor(globals, '__BAKE_TARGET__');
  try {
    globals.__BAKE_TARGET__ = target;
    return run();
  } finally {
    if (old) Object.defineProperty(globals, '__BAKE_TARGET__', old);
    else delete globals.__BAKE_TARGET__;
  }
}
oracleProperty({
  id: 'style-shadows',
  owns: ['packages/core/src/style.js'],
  law: {
    statement: 'For every shadow native keeps its fields and web combines color alpha, opacity, offset and blur.',
    authority: contract + ', packages/core/src/signal/signal.test.ts (shadows encode directly)',
    limits: 'Generated hex, rgb, rgba, named and default colors, before host paint.',
  },
  work: { ratio: 1 },
  histories: shapes(shadowInputs, shadowShapes),
  reached,
  resolve({ shape, n, channels, opacity }) {
    const digits = channels.map((d) => d.toString(16));
    const [r, g, b, a] = channels.map((d) => d * 17);
    const rgb = [r, g, b];
    const short = '#' + digits.join('');
    const long = '#' + digits.map((d) => d + d).join('');
    const colors: Record<string, [string?, number?]> = {
      short: [short.slice(0, 4)],
      'short alpha': [short, a / 255],
      long: [long.slice(0, 7)],
      'long alpha': [long, a / 255],
      rgb: ['rgb(' + rgb + ')'],
      rgba: ['rgba(' + rgb + ',.4)', 0.4],
      named: ['red'],
      default: [],
      'opacity only': [],
      elevation: [],
    };
    const [color, alpha = 1] = colors[shape] ?? [long, a / 255];
    const amount = ['default', 'no opacity', 'elevation'].includes(shape)
      ? undefined
      : shape === 'transparent'
        ? 0
        : shape === 'opaque'
          ? 1
          : opacity / 100;
    const elevation = shape === 'elevation' ? n : undefined;
    const x = ['flat', 'blur only', 'y only', 'elevation'].includes(shape) ? 0 : -n;
    const y = ['flat', 'blur only', 'x only', 'elevation'].includes(shape) ? 0 : n + 1;
    const radius = ['flat', 'x only', 'y only'].includes(shape) ? 0 : n + 2;
    const geometry =
      elevation === undefined ? { shadowOffset: { width: x, height: y }, shadowRadius: radius } : { elevation };
    const style = {
      ...geometry,
      ...(color && { shadowColor: color }),
      ...(amount !== undefined && { shadowOpacity: amount }),
    };
    return { shape, style, x, y, radius, color, amount, elevation, alpha, rgb };
  },
  model({ style, x, y, radius, color, amount, elevation, alpha, rgb }) {
    const geometry = elevation === undefined ? [x, y, radius] : [0, Math.ceil(elevation / 2), 2 * elevation];
    const round = (v: number) => Number(v.toFixed(4));
    const channels = color ? rgb : [0, 0, 0];
    const paint =
      amount === undefined || amount === 1
        ? (color ?? 'rgba(0,0,0,0.2)')
        : color === 'red'
          ? 'color-mix(in srgb, red ' + round(100 * amount) + '%, transparent)'
          : 'rgba(' + [...channels, round(alpha * amount)].join(', ') + ')';
    const visible = amount !== 0 && geometry.some(Boolean);
    return { native: style, web: visible ? { boxShadow: geometry.join('px ') + 'px ' + paint } : {}, overlay: true };
  },
  driver({ style, radius }, observe) {
    function read(target: string) {
      const { styleKind, hostStyle, StyleSheet } = onTarget(target, () => engine(true));
      return hostStyle(styleKind('View'), StyleSheet.create({ style }).style);
    }
    observe(
      'return',
      capture(() => {
        const { styleKind, hostStyle, StyleSheet } = onTarget('ios', () => engine(false));
        const kind = styleKind('View');
        const { base } = StyleSheet.create({ base: { width: radius } });
        const overlay = getStyleOverlay(hostStyle(kind, [base, { height: radius }]));
        return {
          native: read('ios'),
          web: read('web'),
          overlay: overlay?.base === hostStyle(kind, base) && overlay?.key === 'height' && overlay?.val === radius,
        };
      }),
    );
  },
  check: check('shadow'),
  calibrations: calibration('shadow', 'short alpha', 'drops visible shadow', (v) => ({ ...v, web: {} })),
});

// Release conversion discards declarations of the wrong type. In particular
// an offset is a width/height record and a transform may be a Transform builder
// instance even though other properties are scalars.
/** The module as a release app on a device has it. It asks about a name once, so each history has names of its own. */
const release = await onRelease(async () => {
  vi.resetModules();
  return Promise.all([import('./style.js'), import('./transform.js')]).then(
    ([style, { transform }]) => ({ ...style, transform }),
    (error: unknown) => ({ error }),
  );
});
async function onRelease<T>(run: () => Promise<T>) {
  const globals = globalThis as Style;
  globals.__BAKE_DEV__ = false;
  globals.__BAKE_TARGET__ = 'android';
  try {
    return await run();
  } finally {
    delete globals.__BAKE_DEV__;
    delete globals.__BAKE_TARGET__;
  }
}
/** What a release app reports while `run` runs. */
function reports(run: () => void) {
  const globals = globalThis as Style;
  const said: string[] = [];
  globals.__bakeReportWarning = ({ message }: { message: string }) => said.push(message);
  try {
    run();
  } finally {
    delete globals.__bakeReportWarning;
  }
  return said;
}
let histories = 0;
const letters = (n: number) => [...String(n)].map((digit) => 'abcdefghij'[Number(digit)]).join('');

const releaseShapes = [
  'engine property',
  'invalid sheet',
  'offset array',
  'offset number',
  'offset null',
  'offset record',
  'nonfinite',
  'transform instance',
  'transform plain',
];
oracleProperty({
  id: 'style-release',
  owns: ['packages/core/src/style.js'],
  law: {
    statement:
      'For every unchecked style, a property of the CSS engine reaches the host as written, on a View too; any other name drops out, with one warning for each name and run that holds no value.',
    authority:
      'Decision by Audit, 2026-12-26, approval of the plan, with primitives.release.test.ts (values of a wrong type)',
    limits: 'A device with the engine. The host can still refuse a text, without a warning.',
  },
  histories: shapes(fc.record({ shape: fc.constantFrom(...releaseShapes), n: dp }), releaseShapes),
  reached,
  resolve({ shape, n }) {
    const offset =
      shape === 'offset array'
        ? []
        : shape === 'offset number'
          ? n
          : shape === 'offset record'
            ? { width: n, height: -n }
            : null;
    const tr = shape === 'transform instance' ? 'instance' : shape === 'transform plain' ? 'plain' : null;
    return { shape, n, offset, tr, flex: shape === 'nonfinite' ? NaN : undefined };
  },
  model({ offset, n, tr }) {
    const host: Style = { width: n, '--gap': n, '--accent': 'red', color: 'red' };
    if (offset && typeof offset === 'object' && 'height' in offset) host.shadowOffset = offset;
    if (tr === 'instance') host.transform = `translate(${n}px, ${-n}px)`;
    return {
      host,
      // One for each name in two renders, by the name and without the value.
      warned: ['unknown', '-unknown'].map((name) => ({ name, value: false })),
      dropped: otherNames.length,
      reached: [...engineProps.keys()],
      broken: true,
      own: true,
      mutable: true,
    };
  },
  driver({ n, offset, tr, flex }, observe) {
    observe(
      'return',
      capture(() => {
        if ('error' in release) throw release.error;
        const { StyleSheet, styleKind, hostStyle, flatten } = onTarget('android', () =>
          release.createStyleEngine(false),
        );
        const kind = styleKind('View');
        const mine = letters(histories++);
        const transformVal = tr === 'instance' ? release.transform().translate(n, -n) : tr === 'plain' ? {} : undefined;
        const style = {
          width: n,
          height: {},
          ['unknown' + mine]: 'a secret',
          ['-unknown' + mine]: 'a secret',
          '--gap': n,
          '--accent': 'red',
          '--object': {},
          color: 'red',
          shadowOffset: offset,
          flex,
          ...(transformVal !== undefined ? { transform: transformVal } : {}),
        };
        const sheet = StyleSheet.create({ good: style, bad: new Date(n) } as unknown as Record<string, Style>);
        const proto = flatten([{ ['__proto__']: n } as Style]) as Style;
        let rawHost: Style | undefined;
        const said = onHost(() =>
          reports(() => {
            for (let render = 0; render < 2; render++) rawHost = hostStyle(kind, [{ ...sheet.good }, 'bad']);
          }),
        );
        const warned = said.map((message) => ({
          name: /"([^"]*)"/.exec(message)?.[1].replace(mine, ''),
          value: message.includes('secret'),
        }));
        // Alone, each name leaves a declaration or nothing.
        const left = (name: string) =>
          onHost(() => Object.values(hostStyle(kind, { [name]: anyValue(name) }) ?? {}).includes(anyValue(name)));
        const reached = [...engineProps.keys()].filter(left);
        const dropped = otherNames.filter((name) => !left(name)).length;
        const host =
          rawHost && rawHost.transform !== undefined ? { ...rawHost, transform: String(rawHost.transform) } : rawHost;
        return {
          host,
          warned,
          dropped,
          reached,
          broken:
            !Object.isFrozen(sheet.bad) &&
            Reflect.apply(StyleSheet.create, StyleSheet, [null]) === null &&
            flatten('bad' as unknown as Style) === undefined,
          own: Object.hasOwn(proto, '__proto__') && proto['__proto__'] === n,
          mutable: Reflect.deleteProperty(proto, '__proto__'),
        };
      }),
    );
  },
  check: check('release filtering'),
  calibrations: [
    ...calibration('release filtering', 'engine property', 'drops color on a View', (v) => {
      const { color, ...host } = v.host as Style;
      return { ...v, host };
    }),
    ...calibration('release filtering', 'engine property', 'drops a name in silence', (v) => ({ ...v, warned: [] })),
    ...calibration('release filtering', 'engine property', 'puts the value into the warning', (v) => ({
      ...v,
      warned: (v.warned as Style[]).map((one) => ({ ...one, value: true })),
    })),
    ...calibration('release filtering', 'offset record', 'drops usable offset', (v) => ({
      ...v,
      host: { width: (v.host as Style).width },
    })),
    ...calibration('release filtering', 'transform instance', 'drops usable Transform instance', (v) => ({
      ...v,
      host: { width: (v.host as Style).width },
    })),
  ],
});

// ============================================================================
// Signal transform encoding & W3C CSS Transforms matrix composition (up to 5 ops)
// ============================================================================

type BuilderOpSpec = { kind: 'translate' | 'scale' | 'rotate'; x: number; y: number; uniform: boolean };
type RnOpKind =
  | 'translateX'
  | 'translateY'
  | 'translateZ'
  | 'scale'
  | 'scaleX'
  | 'scaleY'
  | 'scaleZ'
  | 'rotate'
  | 'rotateZ'
  | 'skewX'
  | 'skewY';
type RnOpSpec = { kind: RnOpKind; val: number; fmt: 0 | 1 | 2 | 3 };
type CssOpKind =
  | 'translate'
  | 'translateX'
  | 'translateY'
  | 'translate3d'
  | 'translateZ'
  | 'scale'
  | 'scaleX'
  | 'scaleY'
  | 'scale3d'
  | 'scaleZ'
  | 'rotate'
  | 'rotateZ'
  | 'skewX'
  | 'skewY';
type CssOpSpec = { kind: CssOpKind; x: number; y: number; z: number; oneArg: boolean; fmt: 0 | 1 | 2 | 3 };
type TransformInvalidKind =
  | 'none'
  | 'empty'
  | 'bad-fn'
  | 'bad-arity'
  | 'bad-scale'
  | 'bad-dim'
  | 'trailing-garbage'
  | 'rn-invalid-items'
  | 'builder-nonfinite'
  | 'non-transform-val'
  | 'unit-formatting'
  | 'scale-num-edges';

type TransformHistory =
  | { form: 'builder'; ops: BuilderOpSpec[] }
  | { form: 'rn'; ops: RnOpSpec[] }
  | { form: 'css'; ops: CssOpSpec[] }
  | { form: 'invalid'; kind: TransformInvalidKind };

type Point = [number, number];
type PtFn = (p: Point) => Point;

const scaleFromInt = (n: number): number => (n === 0 ? 0.5 : n / 4);
const skewDegFromInt = (n: number): number => Math.max(-35, Math.min(35, n));

function evalPointFns(fns: PtFn[]): [number, number, number, number, number, number] {
  const apply = (pt: Point): Point => {
    let cur = pt;
    for (let i = fns.length - 1; i >= 0; i--) cur = fns[i]!(cur);
    return cur;
  };
  const o = apply([0, 0]);
  const ex = apply([1, 0]);
  const ey = apply([0, 1]);
  return [ex[0] - o[0], ex[1] - o[1], ey[0] - o[0], ey[1] - o[1], o[0], o[1]];
}

const ptT =
  (tx: number, ty: number): PtFn =>
  ([x, y]) => [x + tx, y + ty];
const ptS =
  (sx: number, sy: number): PtFn =>
  ([x, y]) => [sx * x, sy * y];
const ptR = (rad: number): PtFn => {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return ([x, y]) => [x * c - y * s, x * s + y * c];
};
const ptSkX = (rad: number): PtFn => {
  const t = Math.tan(rad);
  return ([x, y]) => [x + y * t, y];
};
const ptSkY = (rad: number): PtFn => {
  const t = Math.tan(rad);
  return ([x, y]) => [x, y + x * t];
};

function formatAngle(deg: number, fmt: 0 | 1 | 2 | 3, allowNumber: boolean): string | number {
  if (fmt === 0) return allowNumber ? deg : `${deg}deg`;
  if (fmt === 1) return `${((deg * Math.PI) / 180).toFixed(6)}rad`;
  if (fmt === 2) return `${(deg / 360).toFixed(6)}turn`;
  return `${((deg * 10) / 9).toFixed(6)}grad`;
}

// CSS Values 4, angles. Read the generated token independently of the output decoder.
// A bare number in an RN transform is in degrees.
function writtenRadians(angle: string | number): number {
  if (typeof angle === 'number') return (angle * Math.PI) / 180;
  const match = /^(-?[0-9.]+)(deg|grad|turn|rad)$/.exec(angle);
  if (!match) throw new Error('Unexpected angle ' + angle);
  const value = Number(match[1]);
  switch (match[2]) {
    case 'turn':
      return value * 2 * Math.PI;
    case 'grad':
      return (value * Math.PI) / 200;
    case 'deg':
      return (value * Math.PI) / 180;
    default:
      return value;
  }
}

function formatScale(s: number, fmt: 0 | 1 | 2 | 3, allowNumber: boolean): string | number {
  if (fmt === 1) return `${+(s * 100).toFixed(4)}%`;
  return allowNumber && fmt === 0 ? s : String(s);
}

// Canonical bake-core Transform2D::compose order: Translate -> Rotate -> Skew (single) -> Scale, no repeats.
const BIT_TX = 1;
const BIT_TY = 2;
const BIT_ROT = 4;
const BIT_SKEW = 8;
const BIT_SX = 16;
const BIT_SY = 32;

function classifyCanonical(steps: Array<{ stage: number; mask: number; pureZ?: boolean }>): 'none' | 'direct' | 'css' {
  if (steps.length === 0) return 'none';
  let stage = 0;
  let seen = 0;
  for (const st of steps) {
    if (st.pureZ) continue;
    if (st.stage < stage || (seen & st.mask) !== 0) return 'css';
    stage = st.stage;
    seen |= st.mask;
  }
  return 'direct';
}

function modelTransform(h: TransformHistory): {
  mode: 'none' | 'direct' | 'css';
  hasTransform: boolean;
  bothEmitted: boolean;
  unitsValid: boolean;
  fallbackIsString: boolean;
  pureZSentinel: 'none' | 'tx' | 'sx';
  matrix: [number, number, number, number, number, number];
  extraChecks?: boolean;
} {
  if (h.form === 'invalid') {
    const needsExtra =
      h.kind === 'scale-num-edges' ||
      h.kind === 'unit-formatting' ||
      h.kind === 'bad-arity' ||
      h.kind === 'bad-dim' ||
      h.kind === 'bad-scale' ||
      h.kind === 'builder-nonfinite' ||
      h.kind === 'non-transform-val';
    return {
      mode: 'none',
      hasTransform: false,
      bothEmitted: false,
      unitsValid: true,
      fallbackIsString: true,
      pureZSentinel: 'none',
      matrix: [1, 0, 0, 1, 0, 0],
      ...(needsExtra ? { extraChecks: true } : {}),
    };
  }
  const fns: PtFn[] = [];
  const steps: Array<{ stage: number; mask: number; pureZ?: boolean }> = [];
  if (h.form === 'builder') {
    for (const op of h.ops) {
      if (op.kind === 'translate') {
        fns.push(ptT(op.x, op.y));
        steps.push({ stage: 0, mask: BIT_TX | BIT_TY });
      } else if (op.kind === 'rotate') {
        fns.push(ptR((op.x * Math.PI) / 180));
        steps.push({ stage: 1, mask: BIT_ROT });
      } else {
        const sx = scaleFromInt(op.x);
        const sy = op.uniform ? sx : scaleFromInt(op.y);
        fns.push(ptS(sx, sy));
        steps.push({ stage: 3, mask: BIT_SX | BIT_SY });
      }
    }
  } else if (h.form === 'rn') {
    for (const op of h.ops) {
      switch (op.kind) {
        case 'translateX':
          fns.push(ptT(op.val, 0));
          steps.push({ stage: 0, mask: BIT_TX });
          break;
        case 'translateY':
          fns.push(ptT(0, op.val));
          steps.push({ stage: 0, mask: BIT_TY });
          break;
        case 'translateZ':
          steps.push({ stage: 0, mask: 0, pureZ: true });
          break;
        case 'rotate':
        case 'rotateZ':
          fns.push(ptR(writtenRadians(formatAngle(op.val, op.fmt, true))));
          steps.push({ stage: 1, mask: BIT_ROT });
          break;
        case 'skewX':
          fns.push(ptSkX(writtenRadians(formatAngle(skewDegFromInt(op.val), op.fmt, true))));
          steps.push({ stage: 2, mask: BIT_SKEW });
          break;
        case 'skewY':
          fns.push(ptSkY(writtenRadians(formatAngle(skewDegFromInt(op.val), op.fmt, true))));
          steps.push({ stage: 2, mask: BIT_SKEW });
          break;
        case 'scale': {
          const s = scaleFromInt(op.val);
          fns.push(ptS(s, s));
          steps.push({ stage: 3, mask: BIT_SX | BIT_SY });
          break;
        }
        case 'scaleX':
          fns.push(ptS(scaleFromInt(op.val), 1));
          steps.push({ stage: 3, mask: BIT_SX });
          break;
        case 'scaleY':
          fns.push(ptS(1, scaleFromInt(op.val)));
          steps.push({ stage: 3, mask: BIT_SY });
          break;
        case 'scaleZ':
          steps.push({ stage: 3, mask: 0, pureZ: true });
          break;
      }
    }
  } else {
    for (const op of h.ops) {
      switch (op.kind) {
        case 'translate': {
          const ty = op.oneArg ? 0 : op.y;
          fns.push(ptT(op.x, ty));
          steps.push({ stage: 0, mask: BIT_TX | BIT_TY });
          break;
        }
        case 'translate3d':
          fns.push(ptT(op.x, op.y));
          steps.push({ stage: 0, mask: BIT_TX | BIT_TY });
          break;
        case 'translateX':
          fns.push(ptT(op.x, 0));
          steps.push({ stage: 0, mask: BIT_TX });
          break;
        case 'translateY':
          fns.push(ptT(0, op.x));
          steps.push({ stage: 0, mask: BIT_TY });
          break;
        case 'translateZ':
          steps.push({ stage: 0, mask: 0, pureZ: true });
          break;
        case 'rotate':
        case 'rotateZ':
          fns.push(ptR(writtenRadians(formatAngle(op.x, op.fmt, false))));
          steps.push({ stage: 1, mask: BIT_ROT });
          break;
        case 'skewX':
          fns.push(ptSkX(writtenRadians(formatAngle(skewDegFromInt(op.x), op.fmt, false))));
          steps.push({ stage: 2, mask: BIT_SKEW });
          break;
        case 'skewY':
          fns.push(ptSkY(writtenRadians(formatAngle(skewDegFromInt(op.x), op.fmt, false))));
          steps.push({ stage: 2, mask: BIT_SKEW });
          break;
        case 'scale': {
          const sx = scaleFromInt(op.x);
          const sy = op.oneArg ? sx : scaleFromInt(op.y);
          fns.push(ptS(sx, sy));
          steps.push({ stage: 3, mask: BIT_SX | BIT_SY });
          break;
        }
        case 'scale3d':
          fns.push(ptS(scaleFromInt(op.x), scaleFromInt(op.y)));
          steps.push({ stage: 3, mask: BIT_SX | BIT_SY });
          break;
        case 'scaleX':
          fns.push(ptS(scaleFromInt(op.x), 1));
          steps.push({ stage: 3, mask: BIT_SX });
          break;
        case 'scaleY':
          fns.push(ptS(1, scaleFromInt(op.x)));
          steps.push({ stage: 3, mask: BIT_SY });
          break;
        case 'scaleZ':
          steps.push({ stage: 3, mask: 0, pureZ: true });
          break;
      }
    }
  }
  const mode = classifyCanonical(steps);
  const onlyPureZ = steps.length > 0 && steps.every((s) => s.pureZ);
  let pureZSentinel: 'none' | 'tx' | 'sx' = 'none';
  if (onlyPureZ && h.form !== 'builder') {
    const first = h.ops[0]!.kind;
    pureZSentinel = first === 'translateZ' ? 'tx' : 'sx';
  }
  return {
    mode,
    hasTransform: steps.length > 0,
    bothEmitted: false,
    unitsValid: true,
    fallbackIsString: true,
    pureZSentinel,
    matrix: evalPointFns(fns),
  };
}

function materializeTransformInput(h: TransformHistory): unknown {
  if (h.form === 'invalid') {
    switch (h.kind) {
      case 'none':
        return 'none';
      case 'empty':
        return '   ';
      case 'bad-fn':
        return 'translate(10px, 0) perspective(500px)';
      case 'bad-arity':
        return 'scale(1, 2, 3)';
      case 'bad-scale':
        return 'scale3d(1, 1, bogus)';
      case 'bad-dim':
        return 'translate3d(0, 0, auto)';
      case 'trailing-garbage':
        return 'translate(10px, 0) garbage';
      case 'rn-invalid-items':
        return [
          null,
          42,
          { unknownKey: 5 },
          { translateX: undefined },
          { translateX: 'auto' },
          { translateY: Number.NaN },
          { translateZ: 'bogus' },
          { scale: '' },
          { scaleX: 'bad' },
          { scaleY: 'Infinity' },
          { scaleZ: 'NaN' },
          { rotate: '' },
          { skewX: 'deg' },
          { skewY: null },
        ];
      case 'builder-nonfinite':
        return transform().translate(Number.NaN, Number.POSITIVE_INFINITY);
      case 'non-transform-val':
        return 42;
      case 'unit-formatting':
        return null;
      case 'scale-num-edges':
        return null;
    }
  }
  if (h.form === 'builder') {
    const t = transform();
    for (const op of h.ops) {
      if (op.kind === 'translate') t.translate(op.x, op.y);
      else if (op.kind === 'rotate') t.rotate(op.x);
      else {
        const sx = scaleFromInt(op.x);
        if (op.uniform) t.scale(sx);
        else t.scale(sx, scaleFromInt(op.y));
      }
    }
    return t;
  }
  if (h.form === 'rn') {
    return h.ops.map((op) => {
      switch (op.kind) {
        case 'translateX':
          return { translateX: op.fmt === 1 ? `${op.val}px` : op.val };
        case 'translateY':
          return { translateY: op.fmt === 1 ? `${op.val}px` : op.val };
        case 'translateZ':
          return { translateZ: op.fmt === 1 ? `${op.val}px` : op.val };
        case 'rotate':
          return { rotate: formatAngle(op.val, op.fmt, true) };
        case 'rotateZ':
          return { rotateZ: formatAngle(op.val, op.fmt, true) };
        case 'skewX':
          return { skewX: formatAngle(skewDegFromInt(op.val), op.fmt, true) };
        case 'skewY':
          return { skewY: formatAngle(skewDegFromInt(op.val), op.fmt, true) };
        case 'scale':
          return { scale: formatScale(scaleFromInt(op.val), op.fmt, true) };
        case 'scaleX':
          return { scaleX: formatScale(scaleFromInt(op.val), op.fmt, true) };
        case 'scaleY':
          return { scaleY: formatScale(scaleFromInt(op.val), op.fmt, true) };
        case 'scaleZ':
          return { scaleZ: formatScale(scaleFromInt(op.val), op.fmt, true) };
      }
    });
  }
  return h.ops
    .map((op) => {
      switch (op.kind) {
        case 'translate':
          return op.oneArg ? `translate(${op.x}px)` : `translate(${op.x}px, ${op.y}px)`;
        case 'translate3d':
          return `translate3d(${op.x}px, ${op.y}px, ${op.z}px)`;
        case 'translateX':
          return `translateX(${op.x}px)`;
        case 'translateY':
          return `translateY(${op.x}px)`;
        case 'translateZ':
          return `translateZ(${op.z}px)`;
        case 'rotate':
          return `rotate(${formatAngle(op.x, op.fmt, false)})`;
        case 'rotateZ':
          return `rotateZ(${formatAngle(op.x, op.fmt, false)})`;
        case 'skewX':
          return `skewX(${formatAngle(skewDegFromInt(op.x), op.fmt, false)})`;
        case 'skewY':
          return `skewY(${formatAngle(skewDegFromInt(op.x), op.fmt, false)})`;
        case 'scale': {
          const sx = formatScale(scaleFromInt(op.x), op.fmt, false);
          return op.oneArg ? `scale(${sx})` : `scale(${sx}, ${formatScale(scaleFromInt(op.y), op.fmt, false)})`;
        }
        case 'scale3d':
          return `scale3d(${formatScale(scaleFromInt(op.x), op.fmt, false)}, ${formatScale(scaleFromInt(op.y), op.fmt, false)}, ${formatScale(scaleFromInt(op.z), op.fmt, false)})`;
        case 'scaleX':
          return `scaleX(${formatScale(scaleFromInt(op.x), op.fmt, false)})`;
        case 'scaleY':
          return `scaleY(${formatScale(scaleFromInt(op.x), op.fmt, false)})`;
        case 'scaleZ':
          return `scaleZ(${formatScale(scaleFromInt(op.z), op.fmt, false)})`;
      }
    })
    .join(' ');
}

// Mirrors bake-core Transform2D::compose (native/rust/crates/bake-core/src/transform.rs:106-131).
function bakeCoreDirectMatrix(
  map: Map<number, { value: number; unit: number }>,
): [number, number, number, number, number, number] {
  const tx = map.get(STYLE_KEY.translateX)?.value ?? 0;
  const ty = map.get(STYLE_KEY.translateY)?.value ?? 0;
  const sx = map.get(STYLE_KEY.scaleX)?.value ?? 1;
  const sy = map.get(STYLE_KEY.scaleY)?.value ?? 1;
  const radOf = (key: number) => {
    const e = map.get(key);
    if (!e) return 0;
    return e.unit === UNIT_RAD ? e.value : (e.value * Math.PI) / 180;
  };
  const rot = radOf(STYLE_KEY.rotate);
  const skx = radOf(STYLE_KEY.skewX);
  const sky = radOf(STYLE_KEY.skewY);
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const tanX = Math.tan(skx);
  const tanY = Math.tan(sky);
  return [
    Math.fround((cos - sin * tanY) * sx),
    Math.fround((sin + cos * tanY) * sx),
    Math.fround((cos * tanX - sin) * sy),
    Math.fround((sin * tanX + cos) * sy),
    Math.fround(tx),
    Math.fround(ty),
  ];
}

// Evaluates CSS `transform:<value>;` text strictly per W3C CSS Transforms Level 1.
function evaluateCssTransformText(cssText: string): [number, number, number, number, number, number] | null {
  const matchDecl = /(?:^|;)transform:([^;]+);/.exec(cssText);
  if (!matchDecl) return null;
  const raw = matchDecl[1]!.trim();
  const re = /\s*([a-zA-Z0-9]+)\(([^()]*)\)/y;
  let pos = 0;
  let m: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
  const mul = (a2: number, b2: number, c2: number, d2: number, e2: number, f2: number) => {
    const [a1, b1, c1, d1, e1, f1] = m;
    m = [
      a1 * a2 + c1 * b2,
      b1 * a2 + d1 * b2,
      a1 * c2 + c1 * d2,
      b1 * c2 + d1 * d2,
      a1 * e2 + c1 * f2 + e1,
      b1 * e2 + d1 * f2 + f1,
    ];
  };
  const px = (s: string): number | null => {
    const t = s.toLowerCase();
    if (t.endsWith('px')) {
      const n = Number(t.slice(0, -2));
      return Number.isFinite(n) ? n : null;
    }
    return t === '0' ? 0 : null;
  };
  const num = (s: string): number | null => {
    if (s.endsWith('%')) {
      const n = Number(s.slice(0, -1));
      return Number.isFinite(n) ? n / 100 : null;
    }
    const n = Number(s);
    return s !== '' && Number.isFinite(n) ? n : null;
  };
  const rad = (s: string): number | null => {
    const t = s.toLowerCase();
    if (t.endsWith('grad')) return (Number(t.slice(0, -4)) * Math.PI) / 200;
    if (t.endsWith('turn')) return Number(t.slice(0, -4)) * Math.PI * 2;
    if (t.endsWith('rad')) return Number(t.slice(0, -3));
    if (t.endsWith('deg')) return (Number(t.slice(0, -3)) * Math.PI) / 180;
    return t === '0' ? 0 : null;
  };
  while (pos < raw.length) {
    re.lastIndex = pos;
    const hit = re.exec(raw);
    if (!hit) return null;
    pos = re.lastIndex;
    const fn = hit[1]!.toLowerCase();
    const args = hit[2]!.split(',').map((s) => s.trim());
    if (fn === 'translate' || fn === 'translate3d') {
      const tx = px(args[0]!);
      const ty = args.length >= 2 ? px(args[1]!) : 0;
      if (tx === null || ty === null) return null;
      mul(1, 0, 0, 1, tx, ty);
    } else if (fn === 'translatex') {
      const tx = px(args[0]!);
      if (tx === null) return null;
      mul(1, 0, 0, 1, tx, 0);
    } else if (fn === 'translatey') {
      const ty = px(args[0]!);
      if (ty === null) return null;
      mul(1, 0, 0, 1, 0, ty);
    } else if (fn === 'translatez') {
      if (px(args[0]!) === null) return null;
    } else if (fn === 'scale' || fn === 'scale3d') {
      const sx = num(args[0]!);
      const sy = args.length >= 2 ? num(args[1]!) : sx;
      if (sx === null || sy === null) return null;
      mul(sx, 0, 0, sy, 0, 0);
    } else if (fn === 'scalex') {
      const sx = num(args[0]!);
      if (sx === null) return null;
      mul(sx, 0, 0, 1, 0, 0);
    } else if (fn === 'scaley') {
      const sy = num(args[0]!);
      if (sy === null) return null;
      mul(1, 0, 0, sy, 0, 0);
    } else if (fn === 'scalez') {
      if (num(args[0]!) === null) return null;
    } else if (fn === 'rotate' || fn === 'rotatez') {
      const r = rad(args[0]!);
      if (r === null || !Number.isFinite(r)) return null;
      mul(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0);
    } else if (fn === 'skewx') {
      const r = rad(args[0]!);
      if (r === null || !Number.isFinite(r)) return null;
      mul(1, 0, Math.tan(r), 1, 0, 0);
    } else if (fn === 'skewy') {
      const r = rad(args[0]!);
      if (r === null || !Number.isFinite(r)) return null;
      mul(1, Math.tan(r), 0, 1, 0, 0);
    } else {
      return null;
    }
  }
  return m;
}

const builderOpArb: fc.Arbitrary<BuilderOpSpec> = fc.record({
  kind: fc.constantFrom<'translate' | 'scale' | 'rotate'>('translate', 'scale', 'rotate'),
  x: fc.integer({ min: -30, max: 30 }),
  y: fc.integer({ min: -30, max: 30 }),
  uniform: fc.boolean(),
});

const rnOpArb: fc.Arbitrary<RnOpSpec> = fc.record({
  kind: fc.constantFrom<RnOpKind>(
    'translateX',
    'translateY',
    'translateZ',
    'scale',
    'scaleX',
    'scaleY',
    'scaleZ',
    'rotate',
    'rotateZ',
    'skewX',
    'skewY',
  ),
  val: fc.integer({ min: -30, max: 30 }),
  fmt: fc.constantFrom<0 | 1 | 2 | 3>(0, 1, 2, 3),
});

const cssOpArb: fc.Arbitrary<CssOpSpec> = fc.record({
  kind: fc.constantFrom<CssOpKind>(
    'translate',
    'translateX',
    'translateY',
    'translate3d',
    'translateZ',
    'scale',
    'scaleX',
    'scaleY',
    'scale3d',
    'scaleZ',
    'rotate',
    'rotateZ',
    'skewX',
    'skewY',
  ),
  x: fc.integer({ min: -30, max: 30 }),
  y: fc.integer({ min: -30, max: 30 }),
  z: fc.integer({ min: -10, max: 10 }),
  oneArg: fc.boolean(),
  fmt: fc.constantFrom<0 | 1 | 2 | 3>(0, 1, 2, 3),
});

const transformHistoryArb: fc.Arbitrary<TransformHistory> = fc.oneof(
  fc.record({ form: fc.constant<'builder'>('builder'), ops: fc.array(builderOpArb, { minLength: 0, maxLength: 5 }) }),
  fc.record({ form: fc.constant<'rn'>('rn'), ops: fc.array(rnOpArb, { minLength: 0, maxLength: 5 }) }),
  fc.record({ form: fc.constant<'css'>('css'), ops: fc.array(cssOpArb, { minLength: 0, maxLength: 5 }) }),
  fc.record({
    form: fc.constant<'invalid'>('invalid'),
    kind: fc.constantFrom<TransformInvalidKind>(
      'none',
      'empty',
      'bad-fn',
      'bad-arity',
      'bad-scale',
      'bad-dim',
      'trailing-garbage',
      'rn-invalid-items',
      'builder-nonfinite',
      'non-transform-val',
      'unit-formatting',
      'scale-num-edges',
    ),
  }),
);

const transformStates = [
  'builder-pure-translate',
  'builder-canonical',
  'builder-repeated',
  'builder-reordered',
  'builder-five-ops',
  'rn-canonical',
  'rn-repeated',
  'rn-reordered',
  'rn-skew-both',
  'rn-pure-z',
  'rn-pure-sz',
  'rn-noncanon-z',
  'css-canonical',
  'css-repeated',
  'css-reordered',
  'css-pure-z',
  'css-pure-sz',
  'invalid-input',
];

const TRANSFORM_STYLE_KEYS = [
  STYLE_KEY.translateX,
  STYLE_KEY.translateY,
  STYLE_KEY.scaleX,
  STYLE_KEY.scaleY,
  STYLE_KEY.rotate,
  STYLE_KEY.skewX,
  STYLE_KEY.skewY,
];

function checkTransformEntryUnits(map: Map<number, { value: number; unit: number }>): boolean {
  for (const k of [STYLE_KEY.translateX, STYLE_KEY.translateY, STYLE_KEY.scaleX, STYLE_KEY.scaleY]) {
    const e = map.get(k);
    if (e && (typeof e.value !== 'number' || !Number.isFinite(e.value) || e.unit !== UNIT_POINT)) return false;
  }
  for (const k of [STYLE_KEY.rotate, STYLE_KEY.skewX, STYLE_KEY.skewY]) {
    const e = map.get(k);
    if (
      e &&
      (typeof e.value !== 'number' || !Number.isFinite(e.value) || (e.unit !== UNIT_DEG && e.unit !== UNIT_RAD))
    ) {
      return false;
    }
  }
  return true;
}

const TRANSFORM_FALLBACK_DEPS = {
  styleKey: STYLE_KEY,
  parseDim,
  parseAngle: (v: unknown) => {
    if (typeof v === 'number') return Number.isFinite(v) ? { value: v, unit: UNIT_DEG } : null;
    if (typeof v === 'string') {
      const s = v.trim().toLowerCase();
      if (!s) return null;
      if (s.endsWith('grad')) return { value: Number(s.slice(0, -4)) * 0.9, unit: UNIT_DEG };
      if (s.endsWith('rad')) return { value: Number(s.slice(0, -3)), unit: UNIT_RAD };
      if (s.endsWith('deg')) return { value: Number(s.slice(0, -3)), unit: UNIT_DEG };
      if (s.endsWith('turn')) return { value: Number(s.slice(0, -4)) * 360, unit: UNIT_DEG };
      const n = Number(s);
      return Number.isFinite(n) ? { value: n, unit: UNIT_DEG } : null;
    }
    return null;
  },
  unitPoint: UNIT_POINT,
  unitDeg: UNIT_DEG,
};

oracleProperty({
  id: 'style-transform-matrix',
  owns: ['packages/core/src/signal/style-transform.js'],
  work: { ratio: 1 },
  law: {
    statement:
      'For every transform list of up to 5 operations across Transform builders, RN arrays, and CSS strings, direct numeric STYLE_KEY entries are emitted only when operations are strictly in core canonical T -> R -> Skew -> S order with no repeated axis, and otherwise ordered CSS text is emitted so the resulting 2D matrix matches W3C CSS Transforms / Chromium within 0.001.',
    authority:
      'W3C CSS Transforms Level 1 §6 & §10, native/rust/crates/bake-core/src/transform.rs (Transform2D::compose), PR #419 audit requirement',
    limits:
      'Px/dp translate offsets, finite scale factors, and skew angles within ±35deg for layout-free matrix comparison.',
  },
  histories: {
    ...campaign,
    arbitrary: transformHistoryArb,
    states: transformStates,
    fixed: [
      {
        name: 'rounded turn amplified by repeated scales',
        enters: ['rn-repeated'],
        history: {
          form: 'rn',
          ops: [
            { kind: 'scale', val: 10, fmt: 0 },
            { kind: 'scale', val: -25, fmt: 0 },
            { kind: 'rotateZ', val: 11, fmt: 2 },
            { kind: 'translateX', val: 24, fmt: 0 },
          ],
        },
      },
    ],
    constructed: [
      {
        name: 'maximum scale and offset around a turn',
        enters: ['rn-reordered'],
        build: (): TransformHistory => ({
          form: 'rn',
          ops: [
            { kind: 'scale', val: 30, fmt: 0 },
            { kind: 'rotateZ', val: 11, fmt: 2 },
            { kind: 'translateX', val: 30, fmt: 0 },
          ],
        }),
      },
      {
        name: 'builder-pure-translate',
        enters: ['builder-pure-translate'],
        build: (): TransformHistory => ({
          form: 'builder',
          ops: [{ kind: 'translate', x: 12, y: -8, uniform: true }],
        }),
      },
      {
        name: 'builder-canonical',
        enters: ['builder-canonical'],
        build: (): TransformHistory => ({
          form: 'builder',
          ops: [
            { kind: 'translate', x: 10, y: -4, uniform: true },
            { kind: 'rotate', x: 30, y: 0, uniform: true },
            { kind: 'scale', x: 6, y: 8, uniform: false },
          ],
        }),
      },
      {
        name: 'builder-repeated',
        enters: ['builder-repeated'],
        build: (): TransformHistory => ({
          form: 'builder',
          ops: [
            { kind: 'translate', x: 10, y: 0, uniform: true },
            { kind: 'rotate', x: 30, y: 0, uniform: true },
            { kind: 'translate', x: 10, y: 0, uniform: true },
          ],
        }),
      },
      {
        name: 'builder-reordered',
        enters: ['builder-reordered'],
        build: (): TransformHistory => ({
          form: 'builder',
          ops: [
            { kind: 'scale', x: 8, y: 8, uniform: true },
            { kind: 'translate', x: 10, y: 0, uniform: true },
          ],
        }),
      },
      {
        name: 'builder-five-ops',
        enters: ['builder-five-ops'],
        build: (): TransformHistory => ({
          form: 'builder',
          ops: [
            { kind: 'translate', x: 8, y: -4, uniform: true },
            { kind: 'rotate', x: 25, y: 0, uniform: true },
            { kind: 'scale', x: 6, y: 4, uniform: false },
            { kind: 'translate', x: -5, y: 12, uniform: true },
            { kind: 'rotate', x: -15, y: 0, uniform: true },
          ],
        }),
      },
      {
        name: 'rn-canonical',
        enters: ['rn-canonical'],
        build: (): TransformHistory => ({
          form: 'rn',
          ops: [
            { kind: 'translateY', val: 6, fmt: 0 },
            { kind: 'translateX', val: 10, fmt: 1 },
            { kind: 'rotate', val: 25, fmt: 0 },
            { kind: 'skewX', val: 15, fmt: 1 },
            { kind: 'scale', val: 6, fmt: 1 },
          ],
        }),
      },
      {
        name: 'rn-repeated',
        enters: ['rn-repeated'],
        build: (): TransformHistory => ({
          form: 'rn',
          ops: [
            { kind: 'translateX', val: 10, fmt: 0 },
            { kind: 'rotate', val: 30, fmt: 0 },
            { kind: 'translateX', val: 10, fmt: 0 },
          ],
        }),
      },
      {
        name: 'rn-reordered',
        enters: ['rn-reordered'],
        build: (): TransformHistory => ({
          form: 'rn',
          ops: [
            { kind: 'scale', val: 8, fmt: 0 },
            { kind: 'translateX', val: 10, fmt: 0 },
          ],
        }),
      },
      {
        name: 'rn-skew-both',
        enters: ['rn-skew-both'],
        build: (): TransformHistory => ({
          form: 'rn',
          ops: [
            { kind: 'skewX', val: 15, fmt: 0 },
            { kind: 'skewY', val: 20, fmt: 2 },
          ],
        }),
      },
      {
        name: 'rn-pure-z',
        enters: ['rn-pure-z'],
        build: (): TransformHistory => ({
          form: 'rn',
          ops: [
            { kind: 'translateZ', val: 0, fmt: 0 },
            { kind: 'scaleZ', val: 4, fmt: 1 },
          ],
        }),
      },
      {
        name: 'rn-pure-sz',
        enters: ['rn-pure-sz'],
        build: (): TransformHistory => ({
          form: 'rn',
          ops: [
            { kind: 'scaleZ', val: 4, fmt: 1 },
            { kind: 'translateZ', val: 5, fmt: 0 },
          ],
        }),
      },
      {
        name: 'rn-noncanon-z',
        enters: ['rn-noncanon-z'],
        build: (): TransformHistory => ({
          form: 'rn',
          ops: [
            { kind: 'scaleY', val: 8, fmt: 0 },
            { kind: 'scaleX', val: 4, fmt: 0 },
            { kind: 'translateZ', val: 2, fmt: 0 },
            { kind: 'scaleZ', val: 4, fmt: 0 },
            { kind: 'translateY', val: 5, fmt: 0 },
          ],
        }),
      },
      {
        name: 'css-canonical',
        enters: ['css-canonical'],
        build: (): TransformHistory => ({
          form: 'css',
          ops: [
            { kind: 'translate3d', x: 10, y: -5, z: 2, oneArg: false, fmt: 0 },
            { kind: 'rotateZ', x: 20, y: 0, z: 0, oneArg: true, fmt: 3 },
            { kind: 'skewY', x: 12, y: 0, z: 0, oneArg: true, fmt: 0 },
            { kind: 'scale3d', x: 8, y: 6, z: 4, oneArg: false, fmt: 1 },
          ],
        }),
      },
      {
        name: 'css-repeated',
        enters: ['css-repeated'],
        build: (): TransformHistory => ({
          form: 'css',
          ops: [
            { kind: 'translate', x: 10, y: 0, z: 0, oneArg: false, fmt: 0 },
            { kind: 'rotate', x: 30, y: 0, z: 0, oneArg: true, fmt: 0 },
            { kind: 'translate', x: 10, y: 0, z: 0, oneArg: true, fmt: 0 },
          ],
        }),
      },
      {
        name: 'css-reordered',
        enters: ['css-reordered'],
        build: (): TransformHistory => ({
          form: 'css',
          ops: [
            { kind: 'scale', x: 8, y: 4, z: 0, oneArg: false, fmt: 0 },
            { kind: 'translate', x: 10, y: 5, z: 0, oneArg: false, fmt: 0 },
          ],
        }),
      },
      {
        name: 'css-pure-z',
        enters: ['css-pure-z'],
        build: (): TransformHistory => ({
          form: 'css',
          ops: [{ kind: 'translateZ', x: 0, y: 0, z: 5, oneArg: true, fmt: 0 }],
        }),
      },
      {
        name: 'css-pure-sz',
        enters: ['css-pure-sz'],
        build: (): TransformHistory => ({
          form: 'css',
          ops: [{ kind: 'scaleZ', x: 0, y: 0, z: 4, oneArg: true, fmt: 0 }],
        }),
      },
      {
        name: 'invalid-input',
        enters: ['invalid-input'],
        build: (): TransformHistory => ({ form: 'invalid', kind: 'scale-num-edges' }),
      },
      {
        name: 'invalid-units',
        enters: ['invalid-input'],
        build: (): TransformHistory => ({ form: 'invalid', kind: 'unit-formatting' }),
      },
      {
        name: 'invalid-arity',
        enters: ['invalid-input'],
        build: (): TransformHistory => ({ form: 'invalid', kind: 'bad-arity' }),
      },
      {
        name: 'invalid-dim',
        enters: ['invalid-input'],
        build: (): TransformHistory => ({ form: 'invalid', kind: 'bad-dim' }),
      },
      {
        name: 'invalid-scale',
        enters: ['invalid-input'],
        build: (): TransformHistory => ({ form: 'invalid', kind: 'bad-scale' }),
      },
      {
        name: 'invalid-builder',
        enters: ['invalid-input'],
        build: (): TransformHistory => ({ form: 'invalid', kind: 'builder-nonfinite' }),
      },
      {
        name: 'invalid-rn',
        enters: ['invalid-input'],
        build: (): TransformHistory => ({ form: 'invalid', kind: 'rn-invalid-items' }),
      },
      {
        name: 'invalid-non-transform',
        enters: ['invalid-input'],
        build: (): TransformHistory => ({ form: 'invalid', kind: 'non-transform-val' }),
      },
    ],
  },
  reached(h) {
    if (h.form === 'invalid') return ['invalid-input'];
    const m = modelTransform(h);
    const out: string[] = [];
    if (h.form === 'builder') {
      if (h.ops.length === 1 && h.ops[0]!.kind === 'translate') out.push('builder-pure-translate');
      else if (m.mode === 'direct') out.push('builder-canonical');
      else if (m.mode === 'css') {
        const kinds = h.ops.map((o) => o.kind);
        if (new Set(kinds).size < kinds.length) out.push('builder-repeated');
        else out.push('builder-reordered');
      }
      if (h.ops.length === 5) out.push('builder-five-ops');
    } else if (h.form === 'rn') {
      if (h.ops.length > 0 && h.ops.every((o) => o.kind === 'translateZ' || o.kind === 'scaleZ')) {
        out.push(h.ops[0]!.kind === 'translateZ' ? 'rn-pure-z' : 'rn-pure-sz');
      } else if (m.mode === 'direct') {
        out.push('rn-canonical');
      } else if (m.mode === 'css') {
        if (h.ops.some((o) => o.kind === 'skewX') && h.ops.some((o) => o.kind === 'skewY')) out.push('rn-skew-both');
        if (h.ops.some((o) => o.kind === 'translateZ') && h.ops.some((o) => o.kind === 'scaleZ')) {
          out.push('rn-noncanon-z');
        }
        const kinds = h.ops.map((o) => o.kind);
        if (new Set(kinds).size < kinds.length) out.push('rn-repeated');
        else out.push('rn-reordered');
      }
    } else {
      if (h.ops.length > 0 && h.ops.every((o) => o.kind === 'translateZ' || o.kind === 'scaleZ')) {
        out.push(h.ops[0]!.kind === 'translateZ' ? 'css-pure-z' : 'css-pure-sz');
      } else if (m.mode === 'direct') {
        out.push('css-canonical');
      } else if (m.mode === 'css') {
        const kinds = h.ops.map((o) => o.kind);
        if (new Set(kinds).size < kinds.length) out.push('css-repeated');
        else out.push('css-reordered');
      }
    }
    return out;
  },
  model: modelTransform,
  driver(h, observe) {
    observe(
      'return',
      capture(() => {
        const checkFallbackIsEmpty = (t: unknown) =>
          encodePropsStyles({ style: { transform: t } }, { checked: false }).size === 0 &&
          encodeTransformFallbackCss(t, TRANSFORM_FALLBACK_DEPS) === '';
        if (h.form === 'invalid' && h.kind === 'scale-num-edges') {
          const extraChecks =
            parseScaleNum(2) === 2 &&
            parseScaleNum('1.5') === 1.5 &&
            parseScaleNum('100%') === 1 &&
            parseScaleNum(' 25% ') === 0.25 &&
            parseScaleNum('') === null &&
            parseScaleNum('   ') === null &&
            parseScaleNum('%') === null &&
            parseScaleNum(' % ') === null &&
            parseScaleNum('bogus') === null &&
            parseScaleNum('Infinity') === null &&
            parseScaleNum(Number.NaN) === null &&
            parseScaleNum(Number.POSITIVE_INFINITY) === null &&
            parseScaleNum(null) === null &&
            parseScaleNum({}) === null;
          return {
            mode: 'none',
            hasTransform: false,
            bothEmitted: false,
            unitsValid: true,
            fallbackIsString: true,
            pureZSentinel: 'none',
            matrix: [1, 0, 0, 1, 0, 0],
            extraChecks,
          };
        }
        if (h.form === 'invalid' && h.kind === 'unit-formatting') {
          const nonPxCss = encodeTransformFallbackCss(
            'scale(2) translate(50%, 10vw) translateX(2vh) translateY(3em) translateZ(1.5rem) scaleZ(2)',
            TRANSFORM_FALLBACK_DEPS,
          );
          const rnUnits = encodeTransformFallbackCss(
            [{ scale: 2 }, { translateX: '25%' }, { translateY: '2rem' }, { translateZ: '4px' }, { scaleZ: 3 }],
            TRANSFORM_FALLBACK_DEPS,
          );
          const extraChecks =
            nonPxCss === 'scale(2) translate(50%, 10vw) translateX(2vh) translateY(3em) translateZ(1.5rem) scaleZ(2)' &&
            rnUnits === 'scale(2) translateX(25%) translateY(2rem) translateZ(4px) scaleZ(3)';
          return {
            mode: 'none',
            hasTransform: false,
            bothEmitted: false,
            unitsValid: true,
            fallbackIsString: true,
            pureZSentinel: 'none',
            matrix: [1, 0, 0, 1, 0, 0],
            extraChecks,
          };
        }
        if (h.form === 'invalid' && h.kind === 'bad-arity') {
          const cases = [
            'translate()',
            'translate(1px, 2px, 3px)',
            'translate3d(1px, 2px)',
            'translateX(1px, 2px)',
            'translateY(1px, 2px)',
            'translateZ(1px, 2px)',
            'scale()',
            'scale(1, 2, 3)',
            'scale3d(1, 1)',
            'scaleX(1, 2)',
            'scaleY(1, 2)',
            'scaleZ(1, 2)',
            'rotate(1deg, 2deg)',
            'skewX(1deg, 2deg)',
            'skewY(1deg, 2deg)',
          ];
          return {
            mode: 'none',
            hasTransform: false,
            bothEmitted: false,
            unitsValid: true,
            fallbackIsString: true,
            pureZSentinel: 'none',
            matrix: [1, 0, 0, 1, 0, 0],
            extraChecks: cases.every(checkFallbackIsEmpty),
          };
        }
        if (h.form === 'invalid' && h.kind === 'bad-dim') {
          const cases = [
            'translate(auto, 0)',
            'translate(0, auto)',
            'translate3d(auto, 0, 0)',
            'translate3d(0, auto, 0)',
            'translate3d(0, 0, auto)',
            'translateX(bogus)',
            'translateY(auto)',
            'translateZ(auto)',
            'rotate(bogus)',
            'skewX(bogus)',
            'skewY(bogus)',
          ];
          return {
            mode: 'none',
            hasTransform: false,
            bothEmitted: false,
            unitsValid: true,
            fallbackIsString: true,
            pureZSentinel: 'none',
            matrix: [1, 0, 0, 1, 0, 0],
            extraChecks: cases.every(checkFallbackIsEmpty),
          };
        }
        if (h.form === 'invalid' && h.kind === 'bad-scale') {
          const cases = [
            'scale(bogus)',
            'scale(1, bogus)',
            'scale3d(bogus, 1, 1)',
            'scale3d(1, bogus, 1)',
            'scale3d(1, 1, bogus)',
            'scaleX(bogus)',
            'scaleY(bogus)',
            'scaleZ(bogus)',
          ];
          return {
            mode: 'none',
            hasTransform: false,
            bothEmitted: false,
            unitsValid: true,
            fallbackIsString: true,
            pureZSentinel: 'none',
            matrix: [1, 0, 0, 1, 0, 0],
            extraChecks: cases.every(checkFallbackIsEmpty),
          };
        }
        if (h.form === 'invalid' && h.kind === 'builder-nonfinite') {
          const cases = [
            transform().translate(Number.NaN, 0),
            transform().translate(0, Number.POSITIVE_INFINITY),
            transform().translate(Number.NaN, 0).rotate(Number.NaN),
            transform().translate(10, Number.NaN).scale(Number.POSITIVE_INFINITY, 1),
            { $$bakeTransform: [99, 1, 2] },
          ];
          const extraChecks =
            cases.every(checkFallbackIsEmpty) &&
            encodePropsStyles(
              { style: { transform: transform().translate(10, Number.NaN).scale(2) } },
              { checked: false },
            ).get(STYLE_KEY.scaleX)?.value === 2 &&
            encodePropsStyles(
              { style: { transform: { $$bakeTransform: [99, 1, 2, 1, 5, 6] } } },
              { checked: false },
            ).get(STYLE_KEY.translateX)?.value === 5;
          return {
            mode: 'none',
            hasTransform: false,
            bothEmitted: false,
            unitsValid: true,
            fallbackIsString: true,
            pureZSentinel: 'none',
            matrix: [1, 0, 0, 1, 0, 0],
            extraChecks,
          };
        }
        if (h.form === 'invalid' && h.kind === 'non-transform-val') {
          const extraChecks = [null, undefined, 42, true, {}].every(checkFallbackIsEmpty);
          return {
            mode: 'none',
            hasTransform: false,
            bothEmitted: false,
            unitsValid: true,
            fallbackIsString: true,
            pureZSentinel: 'none',
            matrix: [1, 0, 0, 1, 0, 0],
            extraChecks,
          };
        }
        const input = materializeTransformInput(h);
        const map = encodePropsStyles(
          { style: { transform: input } },
          h.form === 'invalid' ? { checked: false } : undefined,
        );
        const fallbackRaw = encodeTransformFallbackCss(input, TRANSFORM_FALLBACK_DEPS);
        const extraCss = encodeExtraInlineCss({ transform: input });
        const hasDirect = TRANSFORM_STYLE_KEYS.some((k) => map.has(k));
        const hasExtra = /(?:^|;)transform:[^;]+;/.test(extraCss);
        const mode = hasDirect ? 'direct' : hasExtra ? 'css' : 'none';
        const txEntry = map.get(STYLE_KEY.translateX);
        const sxEntry = map.get(STYLE_KEY.scaleX);
        const pureZSentinel =
          hasDirect &&
          map.size === 1 &&
          h.form !== 'builder' &&
          h.form !== 'invalid' &&
          h.ops.every((o) => o.kind === 'translateZ' || o.kind === 'scaleZ')
            ? txEntry && txEntry.value === 0 && txEntry.unit === UNIT_POINT
              ? 'tx'
              : sxEntry && sxEntry.value === 1 && sxEntry.unit === UNIT_POINT
                ? 'sx'
                : 'none'
            : 'none';
        const matrix = hasDirect
          ? bakeCoreDirectMatrix(map)
          : hasExtra
            ? (evaluateCssTransformText(extraCss) ?? [Number.NaN, 0, 0, 0, 0, 0])
            : [1, 0, 0, 1, 0, 0];
        return {
          mode,
          hasTransform: hasDirect || hasExtra,
          bothEmitted: hasDirect && hasExtra,
          unitsValid: checkTransformEntryUnits(map),
          fallbackIsString: typeof fallbackRaw === 'string',
          pureZSentinel,
          matrix,
        };
      }),
    );
  },
  check(_h, trace, expected) {
    const actual = trace[0]?.value as ReturnType<typeof modelTransform> & { error?: string };
    if (!actual || 'error' in actual) {
      return differs('return', 'transform matrix', trace, [{ checkpoint: 'return', value: expected }])!;
    }
    const metaMismatch =
      actual.mode !== expected.mode ||
      actual.hasTransform !== expected.hasTransform ||
      actual.bothEmitted !== expected.bothEmitted ||
      actual.unitsValid !== expected.unitsValid ||
      actual.fallbackIsString !== expected.fallbackIsString ||
      actual.pureZSentinel !== expected.pureZSentinel ||
      actual.extraChecks !== expected.extraChecks;
    const matrixMismatch =
      !Array.isArray(actual.matrix) ||
      actual.matrix.length !== 6 ||
      actual.matrix.some((v, i) => !Number.isFinite(v) || Math.abs(v - expected.matrix[i]!) > 0.001);
    if (metaMismatch || matrixMismatch) {
      return differs('return', 'transform matrix', trace, [{ checkpoint: 'return', value: expected }])!;
    }
    return pass;
  },
  calibrations: [
    ...[
      { name: 'uses half a circle per turn', degrees: 0.030556 * 180 },
      { name: 'adds 0.01 degrees', degrees: 0.030556 * 360 + 0.01 },
    ].flatMap(({ name, degrees }) =>
      calibration('transform matrix', 'maximum scale and offset around a turn', name, (v) => {
        const radians = (degrees * Math.PI) / 180;
        const c = 7.5 * Math.cos(radians);
        const s = 7.5 * Math.sin(radians);
        return { ...v, matrix: [c, s, -s, c, 30 * c, 30 * s] };
      }),
    ),
    ...calibration('transform matrix', 'builder-repeated', 'overwrites repeated translate key', (v) => ({
      ...v,
      mode: 'direct',
      matrix: [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6), -Math.sin(Math.PI / 6), Math.cos(Math.PI / 6), 10, 0],
    })),
    ...calibration('transform matrix', 'builder-reordered', 'ignores scale-before-translate order', (v) => ({
      ...v,
      mode: 'direct',
      matrix: [2, 0, 0, 2, 10, 0],
    })),
  ],
});
