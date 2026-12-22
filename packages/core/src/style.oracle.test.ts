/*
This oracle owns packages/core/src/style.js. StyleSheet composition preserves the winning
declarations, checked calls reject invalid input, and hostStyle must return the same units,
edges and flex values on a fresh conversion and on a cached sheet.

```ts
StyleSheet.flatten([{ flexGrow: 2 }, [false, { flex: 0 }]]) // ??{ flex: 0 }
hostStyle(view, { marginLeft: 0, marginHorizontal: 3, margin: 5 }) // ??left 0, right 3, top and bottom 5
hostStyle(view, { flex: -1 }) // ??grow 0, shrink 1, basis 'auto' with the view defaults
hostStyle(text, [title, { fontSize: 18 }]) // ??title with fontSize '1.125rem', even on a cache hit
validateStyleProperty('width', '12px', 'View') // ??throws an error naming width
```

Why can a patch with just shadowOffset change an entire boxShadow? The sheet stores
declarations, but the host sees resolved values. An offset must combine with the sheet's
color and blur. Likewise a new flex shorthand starts a new set of longhands, whereas a
new padding shorthand cannot displace a more specific edge.

For every nested composition, the last declaration wins, ignoring falsy parts and
discarding longhands older than the last finite flex (style.d.ts and style.test.ts).
For every margin or padding edge, the explicit value beats the axis, which beats the
shorthand, including zero (react/src/primitives.test.ts and Yoga spacing precedence).
For every finite supported flex, positive, zero and -1 give (v,1,0), (0,0,auto) and
(0,1,auto) respectively, with explicit overrides and unrelated defaults intact.
For every sheet and patch, cached conversion owes the same fields as fresh conversion,
even across repeated writes, skipped declarations and different component defaults.
For every checked declaration, only supported names, components and values pass, and
valid lengths remain dp except for font size and line height in sixteenths of a rem.
For every shadow, native preserves its fields and web combines offset, blur and opacity
into one visible shadow (style.test.ts and signal/signal.test.ts).

The model searches declaration positions and paints edges from low to high priority.
It generates legal values and their invalid neighbors by type, and constructs colors
from channels so it never has to parse them. Cache histories compare two public paths
because convert is private. A second cache implementation would share its failure modes.
Drivers observe returns, identity where reuse matters, and rejection at each public boundary.
The checks compare complete data, including absent fields and signed zero.

Limits are acyclic plain styles, bounded arrays, representative CSS tokens and the
adapter's transform function vocabulary. CSS argument parsing, layout, rasterization
and native drawing belong to the host. Native observations stop at the style overlay.
*/
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import { isDeepStrictEqual } from 'node:util';
import fc from 'fast-check';
import { getStyleOverlay } from './direct-style.js';

import { transform } from './transform.js';

// Loading the registry is part of using the API. Keep import failures inside the
// driver boundary so a broken registration produces a law verdict.
const api = await import('./style.js').catch((error: unknown) => ({ error }));
function engine(checked: boolean) {
  if ('error' in api) throw api.error;
  return api.createStyleEngine(checked);
}

type Style = Record<string, unknown>;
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
const longhands = ['flexGrow', 'flexShrink', 'flexBasis'];
const mergeShapes = ['reset', 'override', 'simultaneous', 'nonfinite', 'no shorthand', 'empty'];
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
    statement: 'For every composition, the last writer wins except longhands preceding a finite flex reset.',
    authority: contract + ', packages/react/src/primitives.test.ts (nested RN style array)',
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
    if (shape === 'nonfinite') parts.push({ flex: Infinity });
    return { shape, parts };
  },
  model({ parts }) {
    const reset = parts.findLastIndex((s) => Number.isFinite(s.flex));
    const flat: Style = {};
    // A reset ends the lifetime of absent longhands. Explicit overrides keep
    // their insertion positions, as on any other own property assignment.
    const keys = parts.flatMap((s: Style, i: number) =>
      Object.keys(s).filter((key) => i >= reset || !longhands.includes(key) || Object.hasOwn(parts[reset], key)),
    );
    for (const key of new Set<string>(keys)) {
      const i = parts.findLastIndex((s) => Object.hasOwn(s, key));
      if (!longhands.includes(key) || i >= reset) flat[key] = parts[i][key];
    }
    const fill = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
    const nestedKeys = Object.keys({ ...parts[0], ...flat }).filter((key) => Object.hasOwn(flat, key));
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
const spacingShapes = ['sparse', 'all', 'axes', 'edges', 'mixed', 'auto'];
const spacingInputs = fc.record({
  shape: fc.constantFrom(...spacingShapes),
  n: dp,
  order: fc.shuffledSubarray([0, 1, 2, 3, 4, 5, 6], { minLength: 7 }),
});
oracleProperty({
  id: 'style-spacing',
  owns: ['packages/core/src/style.js'],
  law: {
    statement: 'For every edge, explicit spacing beats axis spacing and axis beats shorthand in any key order.',
    authority: contract + ', packages/react/src/primitives.test.ts (card padding)',
    limits: 'Physical edges, dp, percentages and margin auto, without logical writing modes.',
  },
  work: { ratio: 1.07 },
  histories: shapes(spacingInputs, spacingShapes),
  reached,
  resolve({ shape, n, order }) {
    const entries: [string, unknown][] = [];
    for (const prefix of ['margin', 'padding']) {
      const values = [prefix === 'margin' ? -n : n, n + 1, n + '%', 0, n + 2, '.5%', n + 3];
      if (shape === 'auto' && prefix === 'margin') values[1] = 'auto';
      for (const i of order) {
        if (shape === 'sparse' && i !== 4) continue;
        if ((shape === 'all' && i > 0) || (shape === 'axes' && i > 2) || (shape === 'edges' && i < 3)) continue;
        if ((shape === 'mixed' || shape === 'auto') && i > 4) continue;
        entries.push([prefix + ['', 'Horizontal', 'Vertical', ...edges][i], values[i]]);
      }
    }
    return { shape, style: Object.fromEntries(entries), reversed: Object.fromEntries(entries.reverse()) };
  },
  model({ style }) {
    const out: Style = {};
    for (const p of ['margin', 'padding']) {
      for (const [suffix, destinations] of [
        ['', edges],
        ['Horizontal', ['Left', 'Right']],
        ['Vertical', ['Top', 'Bottom']],
        ...edges.map((e) => [e, [e]] as const),
      ] as const) {
        if (Object.hasOwn(style, p + suffix)) for (const edge of destinations) out[p + edge] = style[p + suffix];
      }
    }
    return { forward: out, backward: out };
  },
  driver({ style, reversed }, observe) {
    observe(
      'return',
      capture(() => {
        const { hostStyle, styleKind } = engine(true);
        const kind = styleKind('View');
        return { forward: hostStyle(kind, style), backward: hostStyle(kind, reversed) };
      }),
    );
  },
  check: check('spacing'),
  calibrations: calibration('spacing', 'mixed', 'axis displaces explicit zero', (v) => ({
    ...v,
    backward: { ...(v.backward as Style), paddingTop: 1 },
  })),
});

const flexShapes = ['positive', 'zero', 'negative', 'longhands', 'no flex'];
oracleProperty({
  id: 'style-flex',
  owns: ['packages/core/src/style.js'],
  law: {
    statement: 'For every supported flex shorthand, the grow, shrink and basis triple respects overrides and defaults.',
    authority: contract + ', packages/react/src/primitives.test.ts (flex column defaults)',
    limits: 'Defaults supplied by styleKind, before layout.',
  },
  work: { ratio: 1.07 },
  histories: shapes(fc.record({ shape: fc.constantFrom(...flexShapes), n: dp }), flexShapes),
  reached,
  resolve({ shape, n }) {
    const flex = shape === 'negative' ? -1 : shape === 'zero' ? 0 : n / 4;
    const overrides = shape === 'longhands' ? { flexGrow: 0, flexShrink: n + 1, flexBasis: '25%' } : {};
    return { shape, flex: shape === 'no flex' ? undefined : flex, overrides };
  },
  model({ flex, overrides }) {
    const triple = flex === undefined ? [] : flex === -1 ? [0, 1, 'auto'] : flex === 0 ? [0, 0, 'auto'] : [flex, 1, 0];
    const host = { ...defaults, ...Object.fromEntries(triple.map((v, i) => [longhands[i], v])), ...overrides };
    return { host, absent: defaults, falsy: defaults, original: defaults };
  },
  driver({ flex, overrides }, observe) {
    observe(
      'return',
      capture(() => {
        const { hostStyle, styleKind } = engine(true);
        const original = { ...defaults };
        const kind = styleKind('View', original);
        return {
          host: hostStyle(kind, { flex, ...overrides }),
          absent: hostStyle(kind, null),
          falsy: hostStyle(kind, false),
          original,
        };
      }),
    );
  },
  check: check('flex'),
  calibrations: calibration('flex', 'zero', 'zero still shrinks', (v) => ({
    ...v,
    host: { ...(v.host as Style), flexShrink: 1 },
  })),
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
      falsy: {},
      unsheeted: { top: n },
      limit: { left: n },
    };
    return { shape, n, warm, patch: choices[shape], base: { width: n + 1, shadowRadius: n, flexGrow: n } };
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
  width: [-1, '-.1%', '12px', '1', NaN, Infinity, {}, false],
  minHeight: ['auto', -1],
  padding: ['auto', '-1%'],
  margin: ['1rem', NaN, false],
  top: ['auto', Infinity, {}],
  gap: [-1, NaN, Infinity, '1'],
  letterSpacing: ['2', NaN, Infinity],
  flex: [-2, -0.1, '1'],
  opacity: [-0.01, 1.01, '0'],
  shadowOpacity: [2],
  zIndex: [0.2, 2 ** 53],
  fontWeight: [0, 550, 1000, 'heavy', [100], '100x'],
  fontFamily: ['', '  ', 'bad;', 9],
  color: [12, '#ggg', '#abcde', 'notacolor', 'rgba(1,2,3,2)', 'rgb(1,2)'],
  textDecorationLine: ['strike', 'line-through underline'],
  display: ['block'],
  transform: ['skew(2deg)', 'translate(2px) bad', [], {}, 2],
  shadowOffset: [
    1,
    [],
    Object.assign([], { width: 1, height: 2 }),
    Object.assign(() => 0, { width: 1, height: 2 }),
    {},
    { width: 1 },
    { width: '1', height: 0 },
    { width: NaN, height: 1 },
    { width: 0, height: '1' },
    { width: 0, height: Infinity },
  ],
};
const textValues = {
  fontSize: 12,
  lineHeight: 18,
  color: 'red',
  fontStyle: 'normal',
  fontFamily: 'System',
  fontWeight: 400,
  letterSpacing: -1,
  textAlign: 'auto',
  textDecorationLine: 'none',
  textTransform: 'uppercase',
};
const badShapes = [...Object.keys(invalid), 'text on view', 'nonplain'];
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
    statement: 'For every unsupported key, component or value, checked style APIs reject the offending declaration.',
    authority: contract + ', packages/react/src/primitives.release.test.ts (unsupported names)',
    limits: 'Malformed neighbors of supported styles. No guarantee on exact diagnostic prose.',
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
        const view = shape === 'text on view';
        const name = view ? 'View' : 'Text';
        const kind = styleKind(name);
        const entries: [string, unknown][] = view
          ? Object.entries(textValues)
          : shape === 'nonplain'
            ? [
                ['plain object', n],
                ['plain object', new Date(n)],
              ]
            : invalid[shape].map((v) => [shape, v]);
        const checks = entries.map(([key, value]) => {
          const bad = shape === 'nonplain' ? value : { [key]: value };
          return {
            direct: rejection(() => hostStyle(kind, bad), key),
            nested: rejection(() => hostStyle(kind, [{ width: n }, [bad]]), key),
            create: view || rejection(() => StyleSheet.create({ bad } as Record<string, Style>), key),
            validation: shape === 'nonplain' || rejection(() => validateStyleProperty(key, value, name), key),
          };
        });
        return Object.fromEntries(Object.keys(checks[0]).map((k) => [k, checks.every((c) => c[k as keyof typeof c])]));
      }),
    );
  },
  check: check('checked rejection'),
  calibrations: calibration('checked rejection', 'constructor', 'accepts prototype key', (v) => ({
    ...v,
    validation: false,
  })),
});

// Build a legal TextStyle by construction. The host fields below are grouped
// by their public representation, independently of the rule registry.
const goodShapes = ['system', 'stack', 'weight', 'transform', 'null prototype', 'unset'];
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
      pointerEvents: 'none',
      opacity,
      zIndex: -n,
    };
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
      textTransform: 'uppercase',
    };
    const stack = shape === 'stack';
    const special = {
      fontSize: n,
      lineHeight: n + 4,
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
      fontSize: n * 0.0625 + 'rem',
      lineHeight: (n + 4) * 0.0625 + 'rem',
      fontFamily: special.fontFamily === 'System' ? 'system-ui' : special.fontFamily,
      textAlign: special.textAlign === 'auto' ? 'start' : special.textAlign,
      textDecoration: special.textDecorationLine,
      transform: numeric ? 'scale(' + n + ')' : 'translate(4px, 8px) rotate(45deg)',
    };
    return { host, input: host, passThrough: true, registered: true };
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
          return { ...host, transform: String(host?.transform) };
        }
        const passThrough =
          [...Object.keys(plain), 'transform'].every((k) => passesThrough('View', k)) &&
          Object.keys(text).every((k) => passesThrough('Text', k) && !passesThrough('View', k)) &&
          [...Object.keys(special), 'constructor', 'flex', 'marginTop', 'padding', 'shadowOffset'].every(
            (k) => !passesThrough('Text', k),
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
const releaseShapes = [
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
    statement: 'For every unchecked style, unsupported declarations drop out while usable fields retain their values.',
    authority: 'packages/react/src/primitives.release.test.ts (unsupported input and StyleSheet.create)',
    limits: 'Type filtering only. A string can still be rejected later by the host.',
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
    const host: Style = { width: n };
    if (offset && typeof offset === 'object' && 'height' in offset) host.shadowOffset = offset;
    if (tr === 'instance') host.transform = `translate(${n}px, ${-n}px)`;
    return { host, broken: true, own: true, mutable: true };
  },
  driver({ n, offset, tr, flex }, observe) {
    observe(
      'return',
      capture(() => {
        const { StyleSheet, styleKind, hostStyle, flatten } = onTarget('android', () => engine(false));
        const kind = styleKind('View');
        const transformVal = tr === 'instance' ? transform().translate(n, -n) : tr === 'plain' ? {} : undefined;
        const style = {
          width: n,
          height: {},
          unknown: n,
          color: 'red',
          shadowOffset: offset,
          flex,
          ...(transformVal !== undefined ? { transform: transformVal } : {}),
        };
        const sheet = StyleSheet.create({ good: style, bad: new Date(n) } as unknown as Record<string, Style>);
        const proto = flatten([{ ['__proto__']: n } as Style]) as Style;
        const rawHost = hostStyle(kind, [sheet.good, 'bad']);
        const host =
          rawHost && rawHost.transform !== undefined ? { ...rawHost, transform: String(rawHost.transform) } : rawHost;
        return {
          host,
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
