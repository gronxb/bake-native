/*
This oracle owns inline CSS declaration parsing, numeric transform serialization, and CSS 2D affine
transform matrix composition in `packages/core/src/signal/style-values.js`. It observes
`parseCssInlineString(cssText)`, `normalizeTransformProp(t)`, and `composeBakeTransformMatrix(t)`.

```ts
parseCssInlineString('background-color: #fff; --gap: 8px; bg: url(https://x)')
// → { backgroundColor: '#fff', '--gap': '8px', bg: 'url(https://x)' }
normalizeTransformProp({ $$bakeTransform: [1, 10, 20, 2, 2, 3, 3, 45, 0] })
// → 'translate(10px, 20px) scale(2, 3) rotate(45deg)'
composeBakeTransformMatrix('rotate(100grad)') // → [0, 1, -1, 0, 0, 0] (100grad = π/2 rad, not 100 rad)
composeBakeTransformMatrix('translate(10px, 20px) scale(2, 3)') // → [2, 0, 0, 3, 10, 20] (non-commutative)
composeBakeTransformMatrix('translate(10px) perspective(500px)') // → null (CSS Transforms 1 invalidates whole list)
composeBakeTransformMatrix('translate(50%)') // → null (non-px length cannot resolve to 2D affine px matrix)
```

Angle parsing hides a classic suffix trap: `'100grad'.endsWith('rad')` is true, so checking `rad`
before `grad` silently interprets gradians as radians and leaves the `grad` branch dead. Matrix
composition is also order-sensitive: CSS Transforms Level 1 post-multiplies each function left to
right, so `translate(10px, 20px) scale(2, 3)` scales first in local coordinates and translates
afterward, giving `(e, f) = (10, 20)` rather than `(20, 60)`. And under CSS Transforms Level 1,
a CSS transform string is all-or-nothing: a single unknown function, wrong arity, non-px/percentage
length, or trailing garbage token invalidates the entire string rather than silently applying a
partial matrix.

Three parts govern the module. Declaration parsing splits on `;`, splits each declaration on its
first `:` so values containing colons stay intact, skips empty keys or values, preserves `--*`
custom properties verbatim, and camelCases hyphenated property names. Transform normalization
passes strings and non-`$$bakeTransform` values through unchanged and formats `$$bakeTransform`
triplets (`1` translate, `2` scale, `3` rotate) as space-separated CSS functions. Affine matrix
composition maps CSS strings, `$$bakeTransform` arrays, and React Native transform arrays to the
6-tuple `[a, b, c, d, e, f]` column-major 2D matrix (or `null` for nullish, invalid CSS strings, or
unsupported values).

For every string or non-string input, `parseCssInlineString(cssText)` returns `{}` for non-strings
and otherwise parses semicolon-delimited `key: value` pairs, preserving `--*` names, camelCasing
lowercase `-x` sequences, keeping colons inside values, and letting later duplicates win. For every
string, `$$bakeTransform` descriptor, or pass-through value, `normalizeTransformProp(t)` serializes
`$$bakeTransform` translate/scale/rotate triplets to CSS text and returns all other values
unchanged. For every CSS transform string, `$$bakeTransform` tuple list, React Native transform
object array, or unsupported value, `composeBakeTransformMatrix(t)` computes the CSS Transforms
Level 1 2D affine matrix `[a, b, c, d, e, f]` (to 1e-6): empty, whitespace, or ASCII
case-insensitive `'none'` strings yield identity `[1, 0, 0, 1, 0, 0]`; nullish or unsupported
values yield `null`; CSS transform strings enforce CSS Transforms Level 1 whole-list invalidation
(any trailing/intervening garbage, unknown function such as `perspective(...)`, wrong argument
count, non-finite scalar, non-zero unitless length/angle, or non-px length unit such as `%`/`em`
returns `null`); while `$$bakeTransform` op-code tuples and React Native transform object arrays
preserve BakeNative's Signal/RN wire contract (CSS Transforms Level 1 §6, §10.1, §14; CSS Values
and Units Level 4 §7.1 `<angle>` and zero `<length>`/`<angle>`).

The matrix model never multiplies 6-element affine arrays: it applies each geometric point
transformation in right-to-left order to the three basis points `(0, 0)`, `(1, 0)`, and `(0, 1)`,
and recovers `[a, b, c, d, e, f]` from the transformed origin and basis vectors. Constructed histories
force `grad`/`rad`/`turn`/`deg` angle units, unitless `0` lengths/angles, non-commutative chains,
strict CSS invalidation (unknown functions, percentage/em lengths, bad arity, non-finite scalars,
trailing garbage), skew/matrix/3d aliases, and RN/bake wire inputs.

Limits: floating-point matrix entries are compared to 1e-6; percentage lengths in CSS `translate()`
and 3D perspective projections return `null` from 2D affine `composeBakeTransformMatrix` so callers
fall back to full CSS layout resolution.
*/
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { Observation } from '@tanstack/oracles';
import { composeBakeTransformMatrix, normalizeTransformProp, parseCssInlineString } from './style-values.js';

const valueAt = (obs: ReadonlyArray<Observation>, checkpoint: string) =>
  obs.find((o) => o.checkpoint === checkpoint)?.value;

const swap = (trace: ReadonlyArray<Observation>, checkpoint: string, f: (v: any) => unknown) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: f(o.value) } : o));

const round6 = (n: number): number => {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
};

// ============================================================================
// Law 1: parseCssInlineString
// ============================================================================

type DeclSpec =
  | { kind: 'valid'; key: string; val: string; leadSpace: boolean; trailSpace: boolean }
  | { kind: 'custom'; key: string; val: string }
  | { kind: 'empty' }
  | { kind: 'no-colon'; raw: string }
  | { kind: 'empty-key'; val: string }
  | { kind: 'empty-val'; key: string };

type CssInlineHistory =
  | { mode: 'non-string'; tag: 'null' | 'undefined' | 'number' | 'object' }
  | { mode: 'string'; decls: DeclSpec[]; trailingSemi: boolean };

function buildCssString(h: Extract<CssInlineHistory, { mode: 'string' }>): string {
  const parts = h.decls.map((d) => {
    switch (d.kind) {
      case 'valid': {
        const spL = d.leadSpace ? ' ' : '';
        const spR = d.trailSpace ? ' ' : '';
        return `${spL}${d.key}${spR}:${spL}${d.val}${spR}`;
      }
      case 'custom':
        return ` ${d.key} : ${d.val} `;
      case 'empty':
        return '   ';
      case 'no-colon':
        return d.raw;
      case 'empty-key':
        return ` : ${d.val}`;
      case 'empty-val':
        return `${d.key} :   `;
    }
  });
  return parts.join(';') + (h.trailingSemi ? ';' : '');
}

function camelCaseCssName(name: string): string {
  let out = '';
  for (let i = 0; i < name.length; i++) {
    const ch = name[i]!;
    const next = name[i + 1];
    if (ch === '-' && next !== undefined && next >= 'a' && next <= 'z') {
      out += next.toUpperCase();
      i++;
    } else {
      out += ch;
    }
  }
  return out;
}

function modelCssInline(h: CssInlineHistory): Record<string, string> {
  if (h.mode === 'non-string') return {};
  const result: Record<string, string> = {};
  for (const d of h.decls) {
    if (d.kind === 'valid') {
      const k = d.key.trim();
      const v = d.val.trim();
      if (k && v) result[k.startsWith('--') ? k : camelCaseCssName(k.toLowerCase())] = v;
    } else if (d.kind === 'custom') {
      const k = d.key.trim();
      const v = d.val.trim();
      if (k && v) result[k] = v;
    }
  }
  return result;
}

const cssKeyArb = fc.constantFrom(
  'color',
  'background-color',
  'Background-Color',
  'background-image',
  'mask-image',
  '-webkit-mask-image',
  'content',
  'border-top-left-radius',
  '-webkit-line-clamp',
  'font-size',
  'z-index',
  'opacity',
  'OPACITY',
);
const cssCustomKeyArb = fc.constantFrom('--brand-color', '--spacing-2', '--my-var');
const cssValArb = fc.constantFrom(
  'red',
  '#0f172a',
  '12px',
  'url(https://a.b/c.png)',
  'url("data:image/svg+xml;base64,PHN2Zy8+")',
  "url('data:image/svg+xml;utf8,<svg/>')",
  'url(data:image/svg+xml;base64,PHN2Zy8+)',
  '"a\\";b"',
  ')red',
  '1px solid #ccc',
  '0.5',
);

const declSpecArb: fc.Arbitrary<DeclSpec> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant<'valid'>('valid'),
      key: cssKeyArb,
      val: cssValArb,
      leadSpace: fc.boolean(),
      trailSpace: fc.boolean(),
    }) as fc.Arbitrary<DeclSpec>,
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'custom'>('custom'),
      key: cssCustomKeyArb,
      val: cssValArb,
    }) as fc.Arbitrary<DeclSpec>,
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'empty'>('empty') }) as fc.Arbitrary<DeclSpec> },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'no-colon'>('no-colon'),
      raw: fc.constantFrom('broken', 'color'),
    }) as fc.Arbitrary<DeclSpec>,
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'empty-key'>('empty-key'),
      val: fc.constantFrom('10px', 'red'),
    }) as fc.Arbitrary<DeclSpec>,
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'empty-val'>('empty-val'),
      key: fc.constantFrom('color', '--empty'),
    }) as fc.Arbitrary<DeclSpec>,
  },
);

const cssInlineArb: fc.Arbitrary<CssInlineHistory> = fc.oneof(
  {
    weight: 1,
    arbitrary: fc.record({
      mode: fc.constant<'non-string'>('non-string'),
      tag: fc.constantFrom<'null' | 'undefined' | 'number' | 'object'>('null', 'undefined', 'number', 'object'),
    }) as fc.Arbitrary<CssInlineHistory>,
  },
  {
    weight: 6,
    arbitrary: fc.record({
      mode: fc.constant<'string'>('string'),
      decls: fc.array(declSpecArb, { minLength: 0, maxLength: 6 }),
      trailingSemi: fc.boolean(),
    }) as fc.Arbitrary<CssInlineHistory>,
  },
);

const CSS_INLINE_STATES = [
  'non-string-empty',
  'camel-case-hyphen',
  'custom-property-preserved',
  'colon-in-value-preserved',
  'semicolon-in-value-preserved',
  'malformed-skipped',
  'duplicate-last-wins',
] as const;

function cssInlineReached(h: CssInlineHistory): string[] {
  if (h.mode === 'non-string') return ['non-string-empty'];
  const out: string[] = [];
  const seen = new Set<string>();
  let hasDup = false;
  for (const d of h.decls) {
    if (d.kind === 'valid') {
      if (d.key.includes('-')) out.push('camel-case-hyphen');
      if (d.val.includes(':')) out.push('colon-in-value-preserved');
      if (d.val.includes(';')) out.push('semicolon-in-value-preserved');
      const k = camelCaseCssName(d.key.trim().toLowerCase());
      if (seen.has(k)) hasDup = true;
      seen.add(k);
    } else if (d.kind === 'custom') {
      out.push('custom-property-preserved');
      if (d.val.includes(';')) out.push('semicolon-in-value-preserved');
      if (seen.has(d.key.trim())) hasDup = true;
      seen.add(d.key.trim());
    } else {
      out.push('malformed-skipped');
    }
  }
  if (hasDup) out.push('duplicate-last-wins');
  return out;
}

const cssInlineConstructed = [
  {
    name: 'non-string input returns empty object',
    enters: ['non-string-empty'],
    build: (): CssInlineHistory => ({ mode: 'non-string', tag: 'null' }),
  },
  {
    name: 'empty string returns empty object with zero loop iterations',
    enters: [],
    build: (): CssInlineHistory => ({ mode: 'string', decls: [], trailingSemi: false }),
  },
  {
    name: 'hyphenated props camelCase while custom properties stay raw and colons in values survive',
    enters: ['camel-case-hyphen', 'custom-property-preserved', 'colon-in-value-preserved'],
    build: (): CssInlineHistory => ({
      mode: 'string',
      decls: [
        { kind: 'valid', key: 'background-color', val: 'url(https://a.b/c.png)', leadSpace: true, trailSpace: true },
        { kind: 'custom', key: '--brand-color', val: '#0f172a' },
      ],
      trailingSemi: true,
    }),
  },
  {
    name: 'empty segments, missing colons, empty keys, and empty values are ignored',
    enters: ['malformed-skipped', 'camel-case-hyphen'],
    build: (): CssInlineHistory => ({
      mode: 'string',
      decls: [
        { kind: 'empty' },
        { kind: 'no-colon', raw: 'broken' },
        { kind: 'empty-key', val: '10px' },
        { kind: 'empty-val', key: 'color' },
        { kind: 'valid', key: '-webkit-line-clamp', val: '12px', leadSpace: false, trailSpace: false },
      ],
      trailingSemi: false,
    }),
  },
  {
    name: 'duplicate declaration uses the last value',
    enters: ['duplicate-last-wins'],
    build: (): CssInlineHistory => ({
      mode: 'string',
      decls: [
        { kind: 'valid', key: 'color', val: 'red', leadSpace: false, trailSpace: false },
        { kind: 'valid', key: 'color', val: '#0f172a', leadSpace: true, trailSpace: false },
      ],
      trailingSemi: true,
    }),
  },
  {
    name: 'semicolons inside quotes, escaped quotes, and parenthesized data URIs survive',
    enters: ['semicolon-in-value-preserved', 'colon-in-value-preserved', 'camel-case-hyphen'],
    build: (): CssInlineHistory => ({
      mode: 'string',
      decls: [
        {
          kind: 'valid',
          key: 'mask-image',
          val: 'url("data:image/svg+xml;base64,PHN2Zy8+")',
          leadSpace: false,
          trailSpace: false,
        },
        {
          kind: 'valid',
          key: '-webkit-mask-image',
          val: "url('data:image/svg+xml;utf8,<svg/>')",
          leadSpace: true,
          trailSpace: false,
        },
        {
          kind: 'valid',
          key: 'background-image',
          val: 'url(data:image/svg+xml;base64,PHN2Zy8+)',
          leadSpace: true,
          trailSpace: false,
        },
        {
          kind: 'valid',
          key: 'content',
          val: '"a\\";b"',
          leadSpace: true,
          trailSpace: false,
        },
        {
          kind: 'valid',
          key: 'color',
          val: ')red',
          leadSpace: true,
          trailSpace: false,
        },
        {
          kind: 'valid',
          key: 'opacity',
          val: '0.5',
          leadSpace: true,
          trailSpace: false,
        },
      ],
      trailingSemi: true,
    }),
  },
];

oracleProperty<CssInlineHistory, Record<string, string>>({
  id: 'style-parse-css-inline-string',
  owns: ['packages/core/src/signal/style-values.js#parseCssInlineString'],
  law: {
    statement:
      'For every string or non-string input, parseCssInlineString returns {} for non-strings and otherwise parses top-level semicolon-delimited declarations, preserving --* custom properties, camelCasing hyphenated names, keeping colons and quoted/parenthesized semicolons inside values, and letting later duplicates win.',
    authority: 'CSS Syntax Module Level 3 §8.1 (declaration lists) & DOM CSSStyleDeclaration camelCase mapping.',
    limits: 'Trims whitespace around keys and values; does not validate CSS property grammar.',
  },
  histories: {
    arbitrary: cssInlineArb,
    states: [...CSS_INLINE_STATES],
    runs: 100,
    fixedSeeds: [20261210],
    constructed: cssInlineConstructed,
  },
  work: { ratio: 1.05 },
  model: modelCssInline,
  reached: cssInlineReached,
  driver(h, observe) {
    try {
      const input =
        h.mode === 'string'
          ? buildCssString(h)
          : h.tag === 'null'
            ? null
            : h.tag === 'undefined'
              ? undefined
              : h.tag === 'number'
                ? 42
                : { a: 1 };
      observe('parsed', parseCssInlineString(input));
    } catch (error) {
      observe('error', error instanceof Error ? { name: error.name, message: error.message } : String(error));
    }
  },
  check(_h, obs, expected) {
    return (
      differs(
        'error',
        'style-parse-css-inline-string',
        valueAt(obs, 'error'),
        undefined,
        'parseCssInlineString threw',
      ) ??
      differs('parsed', 'style-parse-css-inline-string', valueAt(obs, 'parsed'), expected) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'camelCases custom properties starting with --',
      law: 'style-parse-css-inline-string',
      history: {
        constructed: 'hyphenated props camelCase while custom properties stay raw and colons in values survive',
      },
      corrupt: (trace) =>
        swap(trace, 'parsed', (obj: Record<string, string>) => {
          const copy = { ...obj };
          delete copy['--brand-color'];
          copy.BrandColor = '#0f172a';
          return copy;
        }),
    },
    {
      name: 'keeps first value instead of last on duplicate key',
      law: 'style-parse-css-inline-string',
      history: { constructed: 'duplicate declaration uses the last value' },
      corrupt: (trace) => swap(trace, 'parsed', () => ({ color: 'red' })),
    },
  ],
});

// ============================================================================
// Law 2: normalizeTransformProp
// ============================================================================

type BakeOpTuple =
  | { kind: 1; x: number; y: number }
  | { kind: 2; x: number; y: number }
  | { kind: 3; deg: number }
  | { kind: 4; ax: number; ay: number }
  | { kind: 5; x: number; y: number };

type NormalizeHistory =
  | { mode: 'string'; text: string }
  | { mode: 'bake'; ops: BakeOpTuple[] }
  | { mode: 'passthrough'; kind: 'null' | 'number' | 'array' | 'plain-obj' | 'bad-bake' };

function flattenBakeOps(ops: BakeOpTuple[]): number[] {
  const flat: number[] = [];
  for (const op of ops) {
    if (op.kind === 1 || op.kind === 2 || op.kind === 5) flat.push(op.kind, op.x, op.y);
    else if (op.kind === 3) flat.push(3, op.deg, 0);
    else flat.push(4, op.ax, op.ay);
  }
  return flat;
}

function modelNormalize(h: NormalizeHistory): string | null | number | { tag: string } {
  if (h.mode === 'string') return h.text;
  if (h.mode === 'bake') {
    const out: string[] = [];
    for (const op of h.ops) {
      if (op.kind === 1) out.push(`translate(${op.x}px, ${op.y}px)`);
      else if (op.kind === 2) out.push(`scale(${op.x}, ${op.y})`);
      else if (op.kind === 3) out.push(`rotate(${op.deg}deg)`);
    }
    return out.join(' ');
  }
  if (h.kind === 'null') return null;
  if (h.kind === 'number') return 7;
  return { tag: h.kind };
}

const smallNumArb = fc.integer({ min: -120, max: 120 }).map(
  (n) => n / 2,
  (v) => {
    if (typeof v !== 'number' || !Number.isInteger(v * 2)) throw new Error('not half-step');
    return v * 2;
  },
);

const bakeOpArb: fc.Arbitrary<BakeOpTuple> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constant<1>(1), x: smallNumArb, y: smallNumArb }) as fc.Arbitrary<BakeOpTuple>,
  },
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constant<2>(2), x: smallNumArb, y: smallNumArb }) as fc.Arbitrary<BakeOpTuple>,
  },
  {
    weight: 3,
    arbitrary: fc.record({ kind: fc.constant<3>(3), deg: smallNumArb }) as fc.Arbitrary<BakeOpTuple>,
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant<4>(4), ax: smallNumArb, ay: smallNumArb }) as fc.Arbitrary<BakeOpTuple>,
  },
);

const normalizeArb: fc.Arbitrary<NormalizeHistory> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc.record({
      mode: fc.constant<'string'>('string'),
      text: fc.constantFrom('none', 'translate(5px, 10px)', 'rotate(30deg)'),
    }) as fc.Arbitrary<NormalizeHistory>,
  },
  {
    weight: 5,
    arbitrary: fc.record({
      mode: fc.constant<'bake'>('bake'),
      ops: fc.array(bakeOpArb, { minLength: 0, maxLength: 5 }),
    }) as fc.Arbitrary<NormalizeHistory>,
  },
  {
    weight: 2,
    arbitrary: fc.record({
      mode: fc.constant<'passthrough'>('passthrough'),
      kind: fc.constantFrom<'null' | 'number' | 'array' | 'plain-obj' | 'bad-bake'>(
        'null',
        'number',
        'array',
        'plain-obj',
        'bad-bake',
      ),
    }) as fc.Arbitrary<NormalizeHistory>,
  },
);

const NORMALIZE_STATES = [
  'string-identity',
  'bake-translate-scale-rotate',
  'bake-unknown-kind-skipped',
  'passthrough-ref',
] as const;

function normalizeReached(h: NormalizeHistory): string[] {
  if (h.mode === 'string') return ['string-identity'];
  if (h.mode === 'passthrough') return ['passthrough-ref'];
  const out: string[] = [];
  const kinds = new Set(h.ops.map((o) => o.kind));
  if (kinds.has(1) && kinds.has(2) && kinds.has(3)) out.push('bake-translate-scale-rotate');
  if (kinds.has(4)) out.push('bake-unknown-kind-skipped');
  return out;
}

const normalizeConstructed = [
  {
    name: 'string transform passes through unchanged',
    enters: ['string-identity'],
    build: (): NormalizeHistory => ({ mode: 'string', text: 'translate(5px, 10px)' }),
  },
  {
    name: 'bakeTransform with translate, scale, and rotate serializes all three in order',
    enters: ['bake-translate-scale-rotate'],
    build: (): NormalizeHistory => ({
      mode: 'bake',
      ops: [
        { kind: 1, x: 10, y: -5 },
        { kind: 2, x: 1.5, y: 2 },
        { kind: 3, deg: 45 },
      ],
    }),
  },
  {
    name: 'bakeTransform skips non-1/2/3 op codes',
    enters: ['bake-unknown-kind-skipped'],
    build: (): NormalizeHistory => ({
      mode: 'bake',
      ops: [
        { kind: 1, x: 4, y: 0 },
        { kind: 4, ax: 15, ay: 10 },
      ],
    }),
  },
  {
    name: 'object whose $$bakeTransform is not an array passes through by identity',
    enters: ['passthrough-ref'],
    build: (): NormalizeHistory => ({ mode: 'passthrough', kind: 'bad-bake' }),
  },
];

oracleProperty<NormalizeHistory, string | null | number | { tag: string }>({
  id: 'style-normalize-transform-prop',
  owns: ['packages/core/src/signal/style-values.js#normalizeTransformProp'],
  law: {
    statement:
      'For every string, $$bakeTransform object, or pass-through value, normalizeTransformProp converts $$bakeTransform translate/scale/rotate triplets to space-separated CSS functions and returns all other values unchanged.',
    authority:
      'packages/core/src/transform.js $$bakeTransform [kind, x, y] wire encoding & CSS Transforms Level 1 function syntax.',
    limits: 'Only op codes 1 (translate), 2 (scale), and 3 (rotate) are serialized by normalizeTransformProp.',
  },
  histories: {
    arbitrary: normalizeArb,
    states: [...NORMALIZE_STATES],
    runs: 100,
    fixedSeeds: [20261210],
    constructed: normalizeConstructed,
  },
  work: { ratio: 1.2 },
  model: modelNormalize,
  reached: normalizeReached,
  driver(h, observe) {
    try {
      if (h.mode === 'string') {
        observe('out', normalizeTransformProp(h.text));
      } else if (h.mode === 'bake') {
        observe('out', normalizeTransformProp({ $$bakeTransform: flattenBakeOps(h.ops) }));
      } else if (h.kind === 'null') {
        observe('out', normalizeTransformProp(null));
      } else if (h.kind === 'number') {
        observe('out', normalizeTransformProp(7));
      } else {
        const ref =
          h.kind === 'array'
            ? [{ translateX: 1 }]
            : h.kind === 'plain-obj'
              ? { a: 1 }
              : { $$bakeTransform: 'not-an-array' };
        const res = normalizeTransformProp(ref);
        observe('out', res === ref ? { tag: h.kind } : { tag: 'mutated' });
      }
    } catch (error) {
      observe('error', error instanceof Error ? { name: error.name, message: error.message } : String(error));
    }
  },
  check(_h, obs, expected) {
    return (
      differs(
        'error',
        'style-normalize-transform-prop',
        valueAt(obs, 'error'),
        undefined,
        'normalizeTransformProp threw',
      ) ??
      differs('out', 'style-normalize-transform-prop', valueAt(obs, 'out'), expected) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'drops px units from translate serialization',
      law: 'style-normalize-transform-prop',
      history: { constructed: 'bakeTransform with translate, scale, and rotate serializes all three in order' },
      corrupt: (trace) => swap(trace, 'out', (s: string) => s.replaceAll('px', '')),
    },
  ],
});

// ============================================================================
// Law 3: composeBakeTransformMatrix (CSS Transforms Level 1 2D affine model)
// ============================================================================

type AngleSpec =
  | { kind: 'num'; v: number }
  | { kind: 'str'; v: number; unit: 'deg' | 'rad' | 'grad' | 'turn' | '' }
  | { kind: 'bad-str' }
  | { kind: 'bad-type' };

type PxSpec =
  | { kind: 'num'; v: number }
  | { kind: 'str'; v: number; suffix: 'px' | '' }
  | { kind: 'bad-str' }
  | { kind: 'bad-type' }
  | { kind: 'bad-array' };

type CssAngleSpec =
  | { kind: 'unit'; v: number; unit: 'deg' | 'rad' | 'grad' | 'turn' }
  | { kind: 'zero' }
  | { kind: 'bad'; raw: '45' | 'NaN' | '30foo' };

type CssPxSpec =
  | { kind: 'px'; v: number }
  | { kind: 'zero' }
  | { kind: 'bad'; raw: '50%' | '10em' | '10' | 'invalid' };

type ScaleVal = number | 'bad' | '0x10';

type CssTransformStep =
  | { fn: 'translate'; x: CssPxSpec; y: CssPxSpec | null; extra?: boolean }
  | { fn: 'translate3d'; x: CssPxSpec; y: CssPxSpec | null; z: CssPxSpec | null }
  | { fn: 'translateX' | 'translateY'; d: CssPxSpec; extra?: boolean }
  | { fn: 'scale'; sx: ScaleVal; sy: ScaleVal | null; extra?: boolean }
  | { fn: 'scale3d'; sx: ScaleVal; sy: ScaleVal | null; sz: ScaleVal | null }
  | { fn: 'scaleX' | 'scaleY'; s: ScaleVal; extra?: boolean }
  | { fn: 'rotate' | 'rotateZ'; a: CssAngleSpec; extra?: boolean }
  | { fn: 'skew'; ax: CssAngleSpec; ay: CssAngleSpec | null; extra?: boolean }
  | { fn: 'skewX' | 'skewY'; a: CssAngleSpec; extra?: boolean }
  | { fn: 'matrix'; vals: ScaleVal[] }
  | { fn: 'unknown' };

type RnTransformItem =
  | { kind: 'translateX'; d: PxSpec }
  | { kind: 'translateY'; d: PxSpec }
  | { kind: 'scale'; s: number | 'bad' }
  | { kind: 'scaleX'; s: number | 'bad' }
  | { kind: 'scaleY'; s: number | 'bad' }
  | { kind: 'rotate'; a: AngleSpec }
  | { kind: 'skewX'; a: AngleSpec }
  | { kind: 'skewY'; a: AngleSpec }
  | { kind: 'matrix'; vals: number[] }
  | { kind: 'skip'; v: null | number };

type MatrixHistory =
  | { mode: 'nullish'; kind: 'null' | 'undefined' | 'number' | 'plain-obj' }
  | { mode: 'bake'; ops: BakeOpTuple[] }
  | { mode: 'css-special'; text: '' | '   ' | 'none' | '  NONE  ' | 'bogus' }
  | { mode: 'css'; steps: CssTransformStep[]; upperCase: boolean; trailingGarbage: boolean }
  | { mode: 'rn'; items: RnTransformItem[] };

type Point = [number, number];
type PointTransform = (p: Point) => Point;

function strictCssAngleToRad(a: CssAngleSpec): number | null {
  if (a.kind === 'bad') return null;
  if (a.kind === 'zero') return 0;
  if (a.unit === 'rad') return a.v;
  if (a.unit === 'turn') return a.v * Math.PI * 2;
  if (a.unit === 'grad') return (a.v * Math.PI) / 200;
  return (a.v * Math.PI) / 180;
}

function formatCssAngleSpec(a: CssAngleSpec): string {
  if (a.kind === 'bad') return a.raw;
  if (a.kind === 'zero') return '0';
  return ` ${a.v}${a.unit} `;
}

function strictCssPxToNum(d: CssPxSpec): number | null {
  if (d.kind === 'bad') return null;
  if (d.kind === 'zero') return 0;
  return d.v;
}

function formatCssPxSpec(d: CssPxSpec): string {
  if (d.kind === 'bad') return d.raw;
  if (d.kind === 'zero') return '0';
  return `${d.v}px`;
}

function angleSpecToRad(a: AngleSpec): number {
  if (a.kind === 'num') return (a.v * Math.PI) / 180;
  if (a.kind === 'bad-str' || a.kind === 'bad-type') return 0;
  if (a.unit === 'rad') return a.v;
  if (a.unit === 'turn') return a.v * Math.PI * 2;
  if (a.unit === 'grad') return (a.v * Math.PI) / 200;
  return (a.v * Math.PI) / 180;
}

function materializeAngleForRn(a: AngleSpec): unknown {
  if (a.kind === 'num') return a.v;
  if (a.kind === 'bad-str') return 'invalid';
  if (a.kind === 'bad-type') return true;
  return `${a.v}${a.unit}`;
}

function pxSpecToNum(d: PxSpec): number {
  if (d.kind === 'num' || d.kind === 'str') return d.v;
  return 0;
}

function materializePxForRn(d: PxSpec): unknown {
  if (d.kind === 'num') return d.v;
  if (d.kind === 'str') return `${d.v}${d.suffix}`;
  if (d.kind === 'bad-str') return 'invalid';
  if (d.kind === 'bad-array') return [10];
  return false;
}

/** Independent geometric model: compose point transforms right-to-left on basis points (0,0), (1,0), (0,1). */
function evaluatePointTransforms(transforms: PointTransform[]): number[] {
  const applyAll = (pt: Point): Point => {
    let cur: Point = pt;
    for (let i = transforms.length - 1; i >= 0; i--) {
      cur = transforms[i]!(cur);
    }
    return cur;
  };
  const o = applyAll([0, 0]);
  const ex = applyAll([1, 0]);
  const ey = applyAll([0, 1]);
  return [
    round6(ex[0] - o[0]),
    round6(ex[1] - o[1]),
    round6(ey[0] - o[0]),
    round6(ey[1] - o[1]),
    round6(o[0]),
    round6(o[1]),
  ];
}

const ptTranslate =
  (tx: number, ty: number): PointTransform =>
  ([x, y]) => [x + tx, y + ty];
const ptScale =
  (sx: number, sy: number): PointTransform =>
  ([x, y]) => [sx * x, sy * y];
const ptRotate = (rad: number): PointTransform => {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return ([x, y]) => [x * c - y * s, x * s + y * c];
};
const ptSkew = (axRad: number, ayRad: number): PointTransform => {
  const tx = Math.tan(axRad);
  const ty = Math.tan(ayRad);
  return ([x, y]) => [x + y * tx, y + x * ty];
};
const ptMatrix =
  (a: number, b: number, c: number, d: number, e: number, f: number): PointTransform =>
  ([x, y]) => [a * x + c * y + e, b * x + d * y + f];

function modelMatrix(h: MatrixHistory): number[] | null {
  if (h.mode === 'nullish') return null;
  if (h.mode === 'css-special') return h.text === 'bogus' ? null : [1, 0, 0, 1, 0, 0];
  if (h.mode === 'bake') {
    const fns: PointTransform[] = [];
    for (const op of h.ops) {
      if (op.kind === 1) fns.push(ptTranslate(op.x, op.y));
      else if (op.kind === 2) fns.push(ptScale(op.x, op.y));
      else if (op.kind === 3) fns.push(ptRotate((op.deg * Math.PI) / 180));
      else if (op.kind === 4) fns.push(ptSkew((op.ax * Math.PI) / 180, (op.ay * Math.PI) / 180));
    }
    return evaluatePointTransforms(fns);
  }
  if (h.mode === 'css') {
    if (h.trailingGarbage) return null;
    if (h.steps.length === 0) return [1, 0, 0, 1, 0, 0];
    const fns: PointTransform[] = [];
    for (const st of h.steps) {
      switch (st.fn) {
        case 'translate': {
          if (st.extra) return null;
          const x = strictCssPxToNum(st.x);
          const y = st.y === null ? 0 : strictCssPxToNum(st.y);
          if (x === null || y === null) return null;
          fns.push(ptTranslate(x, y));
          break;
        }
        case 'translate3d': {
          if (st.y === null || st.z === null) return null;
          const x = strictCssPxToNum(st.x);
          const y = strictCssPxToNum(st.y);
          const z = strictCssPxToNum(st.z);
          if (x === null || y === null || z === null) return null;
          fns.push(ptTranslate(x, y));
          break;
        }
        case 'translateX': {
          if (st.extra) return null;
          const x = strictCssPxToNum(st.d);
          if (x === null) return null;
          fns.push(ptTranslate(x, 0));
          break;
        }
        case 'translateY': {
          if (st.extra) return null;
          const y = strictCssPxToNum(st.d);
          if (y === null) return null;
          fns.push(ptTranslate(0, y));
          break;
        }
        case 'scale': {
          if (st.extra || typeof st.sx !== 'number') return null;
          let sy: number;
          if (st.sy === null) sy = st.sx;
          else if (typeof st.sy === 'number') sy = st.sy;
          else return null;
          fns.push(ptScale(st.sx, sy));
          break;
        }
        case 'scale3d': {
          if (typeof st.sx !== 'number' || typeof st.sy !== 'number' || typeof st.sz !== 'number') return null;
          fns.push(ptScale(st.sx, st.sy));
          break;
        }
        case 'scaleX': {
          if (st.extra || typeof st.s !== 'number') return null;
          fns.push(ptScale(st.s, 1));
          break;
        }
        case 'scaleY': {
          if (st.extra || typeof st.s !== 'number') return null;
          fns.push(ptScale(1, st.s));
          break;
        }
        case 'rotate':
        case 'rotateZ': {
          if (st.extra) return null;
          const rad = strictCssAngleToRad(st.a);
          if (rad === null) return null;
          fns.push(ptRotate(rad));
          break;
        }
        case 'skew': {
          if (st.extra) return null;
          const ax = strictCssAngleToRad(st.ax);
          const ay = st.ay === null ? 0 : strictCssAngleToRad(st.ay);
          if (ax === null || ay === null) return null;
          fns.push(ptSkew(ax, ay));
          break;
        }
        case 'skewX': {
          if (st.extra) return null;
          const ax = strictCssAngleToRad(st.a);
          if (ax === null) return null;
          fns.push(ptSkew(ax, 0));
          break;
        }
        case 'skewY': {
          if (st.extra) return null;
          const ay = strictCssAngleToRad(st.a);
          if (ay === null) return null;
          fns.push(ptSkew(0, ay));
          break;
        }
        case 'matrix': {
          if (st.vals.length !== 6) return null;
          const nums: number[] = [];
          for (const v of st.vals) {
            if (typeof v !== 'number') return null;
            nums.push(v);
          }
          fns.push(ptMatrix(nums[0]!, nums[1]!, nums[2]!, nums[3]!, nums[4]!, nums[5]!));
          break;
        }
        case 'unknown':
          return null;
      }
    }
    return evaluatePointTransforms(fns);
  }
  // RN transform array
  const fns: PointTransform[] = [];
  for (const item of h.items) {
    switch (item.kind) {
      case 'translateX':
        fns.push(ptTranslate(pxSpecToNum(item.d), 0));
        break;
      case 'translateY':
        fns.push(ptTranslate(0, pxSpecToNum(item.d)));
        break;
      case 'scale': {
        const s = item.s === 'bad' ? NaN : item.s;
        if (Number.isFinite(s)) fns.push(ptScale(s, s));
        break;
      }
      case 'scaleX': {
        const s = item.s === 'bad' ? NaN : item.s;
        if (Number.isFinite(s)) fns.push(ptScale(s, 1));
        break;
      }
      case 'scaleY': {
        const s = item.s === 'bad' ? NaN : item.s;
        if (Number.isFinite(s)) fns.push(ptScale(1, s));
        break;
      }
      case 'rotate':
        fns.push(ptRotate(angleSpecToRad(item.a)));
        break;
      case 'skewX':
        fns.push(ptSkew(angleSpecToRad(item.a), 0));
        break;
      case 'skewY':
        fns.push(ptSkew(0, angleSpecToRad(item.a)));
        break;
      case 'matrix':
        if (item.vals.length >= 6) {
          fns.push(ptMatrix(item.vals[0]!, item.vals[1]!, item.vals[2]!, item.vals[3]!, item.vals[4]!, item.vals[5]!));
        }
        break;
      case 'skip':
        break;
    }
  }
  return evaluatePointTransforms(fns);
}

function buildCssTransformString(steps: CssTransformStep[], upperCase: boolean, trailingGarbage: boolean): string {
  const fmtName = (n: string) => (upperCase ? n.toUpperCase() : n);
  const body = steps
    .map((st) => {
      switch (st.fn) {
        case 'translate': {
          const base =
            st.y === null ? formatCssPxSpec(st.x) : `${formatCssPxSpec(st.x)}, ${formatCssPxSpec(st.y)}`;
          return `${fmtName('translate')}(${st.extra ? `${base}, 1px, 2px` : base})`;
        }
        case 'translate3d':
          if (st.y === null) return `${fmtName('translate3d')}(${formatCssPxSpec(st.x)})`;
          if (st.z === null) return `${fmtName('translate3d')}(${formatCssPxSpec(st.x)}, ${formatCssPxSpec(st.y)})`;
          return `${fmtName('translate3d')}(${formatCssPxSpec(st.x)}, ${formatCssPxSpec(st.y)}, ${formatCssPxSpec(st.z)})`;
        case 'translateX':
        case 'translateY':
          return `${fmtName(st.fn)}(${formatCssPxSpec(st.d)}${st.extra ? ', 1px' : ''})`;
        case 'scale': {
          const base = st.sy === null ? `${st.sx}` : `${st.sx}, ${st.sy}`;
          return `${fmtName('scale')}(${st.extra ? `${base}, 1, 1` : base})`;
        }
        case 'scale3d':
          if (st.sy === null) return `${fmtName('scale3d')}(${st.sx})`;
          if (st.sz === null) return `${fmtName('scale3d')}(${st.sx}, ${st.sy})`;
          return `${fmtName('scale3d')}(${st.sx}, ${st.sy}, ${st.sz})`;
        case 'scaleX':
        case 'scaleY':
          return `${fmtName(st.fn)}(${st.s}${st.extra ? ', 1' : ''})`;
        case 'rotate':
        case 'rotateZ':
          return `${fmtName(st.fn)}(${formatCssAngleSpec(st.a)}${st.extra ? ', 1deg' : ''})`;
        case 'skew': {
          const base =
            st.ay === null ? formatCssAngleSpec(st.ax) : `${formatCssAngleSpec(st.ax)}, ${formatCssAngleSpec(st.ay)}`;
          return `${fmtName('skew')}(${st.extra ? `${base}, 1deg, 2deg` : base})`;
        }
        case 'skewX':
        case 'skewY':
          return `${fmtName(st.fn)}(${formatCssAngleSpec(st.a)}${st.extra ? ', 1deg' : ''})`;
        case 'matrix':
          return `${fmtName('matrix')}(${st.vals.join(', ')})`;
        case 'unknown':
          return 'perspective(500px)';
      }
    })
    .join(' ');
  return trailingGarbage ? `${body} bogus` : body;
}

function buildRnTransformArray(items: RnTransformItem[]): unknown[] {
  return items.map((item) => {
    switch (item.kind) {
      case 'translateX':
        return { translateX: materializePxForRn(item.d) };
      case 'translateY':
        return { translateY: materializePxForRn(item.d) };
      case 'scale':
        return { scale: item.s };
      case 'scaleX':
        return { scaleX: item.s };
      case 'scaleY':
        return { scaleY: item.s };
      case 'rotate':
        return { rotate: materializeAngleForRn(item.a) };
      case 'skewX':
        return { skewX: materializeAngleForRn(item.a) };
      case 'skewY':
        return { skewY: materializeAngleForRn(item.a) };
      case 'matrix':
        return { matrix: item.vals };
      case 'skip':
        return item.v;
    }
  });
}

// Keep skew angles well away from ±90deg where tan(θ) blows up.
const safeAngleDegArb = fc.integer({ min: -60, max: 60 });
const safeAngleNumArb = fc.constantFrom(-45, -30, 0, 15, 30, 45);
const safeRadArb = fc.constantFrom(-0.5, 0, 0.25, 0.5, 1);
const safeTurnArb = fc.constantFrom(-0.125, 0, 0.0625, 0.125);
const safeGradArb = fc.constantFrom(-50, 0, 25, 50);

const angleSpecArb: fc.Arbitrary<AngleSpec> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constant<'num'>('num'), v: safeAngleDegArb }) as fc.Arbitrary<AngleSpec>,
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant<'str'>('str'),
      v: safeAngleNumArb,
      unit: fc.constant<'deg'>('deg'),
    }) as fc.Arbitrary<AngleSpec>,
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'str'>('str'),
      v: safeRadArb,
      unit: fc.constant<'rad'>('rad'),
    }) as fc.Arbitrary<AngleSpec>,
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'str'>('str'),
      v: safeGradArb,
      unit: fc.constant<'grad'>('grad'),
    }) as fc.Arbitrary<AngleSpec>,
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'str'>('str'),
      v: safeTurnArb,
      unit: fc.constant<'turn'>('turn'),
    }) as fc.Arbitrary<AngleSpec>,
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'str'>('str'),
      v: safeAngleNumArb,
      unit: fc.constant<''>(''),
    }) as fc.Arbitrary<AngleSpec>,
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'bad-str'>('bad-str') }) as fc.Arbitrary<AngleSpec> },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'bad-type'>('bad-type') }) as fc.Arbitrary<AngleSpec> },
);

const pxSpecArb: fc.Arbitrary<PxSpec> = fc.oneof(
  { weight: 2, arbitrary: fc.record({ kind: fc.constant<'num'>('num'), v: smallNumArb }) as fc.Arbitrary<PxSpec> },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant<'str'>('str'),
      v: smallNumArb,
      suffix: fc.constantFrom<'px' | ''>('px', ''),
    }) as fc.Arbitrary<PxSpec>,
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'bad-str'>('bad-str') }) as fc.Arbitrary<PxSpec> },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'bad-type'>('bad-type') }) as fc.Arbitrary<PxSpec> },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'bad-array'>('bad-array') }) as fc.Arbitrary<PxSpec> },
);

const cssScaleValArb: fc.Arbitrary<ScaleVal> = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom(-2, -1, -0.5, 0, 0.5, 1, 1.5, 2, 3) },
  { weight: 1, arbitrary: fc.constantFrom<'bad' | '0x10'>('bad', '0x10') },
);

const scaleValArb = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(-2, -1, -0.5, 0, 0.5, 1, 1.5, 2, 3) },
  { weight: 1, arbitrary: fc.constant<'bad'>('bad') },
);

const cssAngleSpecArb: fc.Arbitrary<CssAngleSpec> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant<'unit'>('unit'),
      v: safeAngleNumArb,
      unit: fc.constant<'deg'>('deg'),
    }) as fc.Arbitrary<CssAngleSpec>,
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'unit'>('unit'),
      v: safeRadArb,
      unit: fc.constant<'rad'>('rad'),
    }) as fc.Arbitrary<CssAngleSpec>,
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'unit'>('unit'),
      v: safeGradArb,
      unit: fc.constant<'grad'>('grad'),
    }) as fc.Arbitrary<CssAngleSpec>,
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'unit'>('unit'),
      v: safeTurnArb,
      unit: fc.constant<'turn'>('turn'),
    }) as fc.Arbitrary<CssAngleSpec>,
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'zero'>('zero') }) as fc.Arbitrary<CssAngleSpec> },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'bad'>('bad'),
      raw: fc.constantFrom<'45' | 'NaN' | '30foo'>('45', 'NaN', '30foo'),
    }) as fc.Arbitrary<CssAngleSpec>,
  },
);

const cssPxSpecArb: fc.Arbitrary<CssPxSpec> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ kind: fc.constant<'px'>('px'), v: smallNumArb }) as fc.Arbitrary<CssPxSpec> },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'zero'>('zero') }) as fc.Arbitrary<CssPxSpec> },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'bad'>('bad'),
      raw: fc.constantFrom<'50%' | '10em' | '10' | 'invalid'>('50%', '10em', '10', 'invalid'),
    }) as fc.Arbitrary<CssPxSpec>,
  },
);

const cssStepArb: fc.Arbitrary<CssTransformStep> = fc.oneof(
  fc.record({
    fn: fc.constant<'translate'>('translate'),
    x: cssPxSpecArb,
    y: fc.option(cssPxSpecArb, { nil: null }),
    extra: fc.boolean(),
  }) as fc.Arbitrary<CssTransformStep>,
  fc.record({
    fn: fc.constant<'translate3d'>('translate3d'),
    x: cssPxSpecArb,
    y: fc.option(cssPxSpecArb, { nil: null }),
    z: fc.option(cssPxSpecArb, { nil: null }),
  }) as fc.Arbitrary<CssTransformStep>,
  fc.record({
    fn: fc.constantFrom<'translateX' | 'translateY'>('translateX', 'translateY'),
    d: cssPxSpecArb,
    extra: fc.boolean(),
  }) as fc.Arbitrary<CssTransformStep>,
  fc.record({
    fn: fc.constant<'scale'>('scale'),
    sx: cssScaleValArb,
    sy: fc.option(cssScaleValArb, { nil: null }),
    extra: fc.boolean(),
  }) as fc.Arbitrary<CssTransformStep>,
  fc.record({
    fn: fc.constant<'scale3d'>('scale3d'),
    sx: cssScaleValArb,
    sy: fc.option(cssScaleValArb, { nil: null }),
    sz: fc.option(cssScaleValArb, { nil: null }),
  }) as fc.Arbitrary<CssTransformStep>,
  fc.record({
    fn: fc.constantFrom<'scaleX' | 'scaleY'>('scaleX', 'scaleY'),
    s: cssScaleValArb,
    extra: fc.boolean(),
  }) as fc.Arbitrary<CssTransformStep>,
  fc.record({
    fn: fc.constantFrom<'rotate' | 'rotateZ'>('rotate', 'rotateZ'),
    a: cssAngleSpecArb,
    extra: fc.boolean(),
  }) as fc.Arbitrary<CssTransformStep>,
  fc.record({
    fn: fc.constant<'skew'>('skew'),
    ax: cssAngleSpecArb,
    ay: fc.option(cssAngleSpecArb, { nil: null }),
    extra: fc.boolean(),
  }) as fc.Arbitrary<CssTransformStep>,
  fc.record({
    fn: fc.constantFrom<'skewX' | 'skewY'>('skewX', 'skewY'),
    a: cssAngleSpecArb,
    extra: fc.boolean(),
  }) as fc.Arbitrary<CssTransformStep>,
  fc.record({
    fn: fc.constant<'matrix'>('matrix'),
    vals: fc.array(cssScaleValArb, { minLength: 4, maxLength: 7 }),
  }) as fc.Arbitrary<CssTransformStep>,
  fc.record({ fn: fc.constant<'unknown'>('unknown') }) as fc.Arbitrary<CssTransformStep>,
);

const rnItemArb: fc.Arbitrary<RnTransformItem> = fc.oneof(
  fc.record({ kind: fc.constant<'translateX'>('translateX'), d: pxSpecArb }) as fc.Arbitrary<RnTransformItem>,
  fc.record({ kind: fc.constant<'translateY'>('translateY'), d: pxSpecArb }) as fc.Arbitrary<RnTransformItem>,
  fc.record({ kind: fc.constant<'scale'>('scale'), s: scaleValArb }) as fc.Arbitrary<RnTransformItem>,
  fc.record({ kind: fc.constant<'scaleX'>('scaleX'), s: scaleValArb }) as fc.Arbitrary<RnTransformItem>,
  fc.record({ kind: fc.constant<'scaleY'>('scaleY'), s: scaleValArb }) as fc.Arbitrary<RnTransformItem>,
  fc.record({ kind: fc.constant<'rotate'>('rotate'), a: angleSpecArb }) as fc.Arbitrary<RnTransformItem>,
  fc.record({ kind: fc.constant<'skewX'>('skewX'), a: angleSpecArb }) as fc.Arbitrary<RnTransformItem>,
  fc.record({ kind: fc.constant<'skewY'>('skewY'), a: angleSpecArb }) as fc.Arbitrary<RnTransformItem>,
  fc.record({
    kind: fc.constant<'matrix'>('matrix'),
    vals: fc.array(fc.constantFrom(-1, 0, 0.5, 1, 2, 5), { minLength: 4, maxLength: 6 }),
  }) as fc.Arbitrary<RnTransformItem>,
  fc.record({
    kind: fc.constant<'skip'>('skip'),
    v: fc.constantFrom<null | number>(null, 42),
  }) as fc.Arbitrary<RnTransformItem>,
);

const safeBakeOpArb: fc.Arbitrary<BakeOpTuple> = fc.oneof(
  fc.record({ kind: fc.constant<1>(1), x: smallNumArb, y: smallNumArb }) as fc.Arbitrary<BakeOpTuple>,
  fc.record({
    kind: fc.constant<2>(2),
    x: fc.constantFrom(-2, 0.5, 1, 2, 3),
    y: fc.constantFrom(-1, 0.5, 1, 2),
  }) as fc.Arbitrary<BakeOpTuple>,
  fc.record({ kind: fc.constant<3>(3), deg: safeAngleDegArb }) as fc.Arbitrary<BakeOpTuple>,
  fc.record({ kind: fc.constant<4>(4), ax: safeAngleNumArb, ay: safeAngleNumArb }) as fc.Arbitrary<BakeOpTuple>,
  fc.record({ kind: fc.constant<5>(5), x: safeAngleNumArb, y: safeAngleNumArb }) as fc.Arbitrary<BakeOpTuple>,
);

const matrixArb: fc.Arbitrary<MatrixHistory> = fc.oneof(
  {
    weight: 1,
    arbitrary: fc.record({
      mode: fc.constant<'nullish'>('nullish'),
      kind: fc.constantFrom<'null' | 'undefined' | 'number' | 'plain-obj'>('null', 'undefined', 'number', 'plain-obj'),
    }) as fc.Arbitrary<MatrixHistory>,
  },
  {
    weight: 2,
    arbitrary: fc.record({
      mode: fc.constant<'bake'>('bake'),
      ops: fc.array(safeBakeOpArb, { minLength: 0, maxLength: 4 }),
    }) as fc.Arbitrary<MatrixHistory>,
  },
  {
    weight: 1,
    arbitrary: fc.record({
      mode: fc.constant<'css-special'>('css-special'),
      text: fc.constantFrom<'' | '   ' | 'none' | '  NONE  ' | 'bogus'>('', '   ', 'none', '  NONE  ', 'bogus'),
    }) as fc.Arbitrary<MatrixHistory>,
  },
  {
    weight: 5,
    arbitrary: fc.record({
      mode: fc.constant<'css'>('css'),
      steps: fc.array(cssStepArb, { minLength: 1, maxLength: 6 }),
      upperCase: fc.boolean(),
      trailingGarbage: fc.boolean(),
    }) as fc.Arbitrary<MatrixHistory>,
  },
  {
    weight: 3,
    arbitrary: fc.record({
      mode: fc.constant<'rn'>('rn'),
      items: fc.array(rnItemArb, { minLength: 0, maxLength: 10 }),
    }) as fc.Arbitrary<MatrixHistory>,
  },
);

const MATRIX_STATES = [
  'null-or-unsupported',
  'css-none-identity',
  'css-unmatched-null',
  'non-commutative-order',
  'angle-grad',
  'angle-rad',
  'angle-turn',
  'angle-deg-and-zero',
  'css-zero-length-valid',
  'css-strict-unknown-fn-null',
  'css-strict-bad-unit-null',
  'css-strict-bad-arity-null',
  'css-strict-trailing-garbage-null',
  'bake-all-four-ops',
  'bake-unknown-op-ignored',
  'css-matrix-valid',
  'css-skew-xy',
  'rn-all-ops-and-skip',
  'rn-non-string-array-px-ignored',
] as const;

function hasCssAngleUnit(steps: CssTransformStep[], unit: 'grad' | 'rad' | 'turn' | 'deg'): boolean {
  for (const st of steps) {
    if (
      (st.fn === 'rotate' || st.fn === 'rotateZ' || st.fn === 'skewX' || st.fn === 'skewY') &&
      st.a.kind === 'unit' &&
      st.a.unit === unit
    ) {
      return true;
    }
    if (
      st.fn === 'skew' &&
      ((st.ax.kind === 'unit' && st.ax.unit === unit) || (st.ay?.kind === 'unit' && st.ay.unit === unit))
    ) {
      return true;
    }
  }
  return false;
}

function matrixReached(h: MatrixHistory): string[] {
  const out: string[] = [];
  if (h.mode === 'nullish') out.push('null-or-unsupported');
  if (h.mode === 'css-special') {
    if (h.text === 'bogus') out.push('css-unmatched-null');
    else out.push('css-none-identity');
  }
  if (h.mode === 'bake') {
    const ks = new Set(h.ops.map((o) => o.kind));
    if (ks.has(1) && ks.has(2) && ks.has(3) && ks.has(4)) out.push('bake-all-four-ops');
    if (ks.has(5)) out.push('bake-unknown-op-ignored');
  }
  if (h.mode === 'css') {
    const valid = modelMatrix(h) !== null;
    if (valid) {
      if (hasCssAngleUnit(h.steps, 'grad')) out.push('angle-grad');
      if (hasCssAngleUnit(h.steps, 'rad')) out.push('angle-rad');
      if (hasCssAngleUnit(h.steps, 'turn')) out.push('angle-turn');
      if (
        hasCssAngleUnit(h.steps, 'deg') &&
        h.steps.some(
          (s) =>
            ((s.fn === 'rotate' || s.fn === 'rotateZ' || s.fn === 'skewX' || s.fn === 'skewY') &&
              s.a.kind === 'zero') ||
            (s.fn === 'skew' && (s.ax.kind === 'zero' || s.ay?.kind === 'zero')),
        )
      ) {
        out.push('angle-deg-and-zero');
      }
      if (
        h.steps.some(
          (s) =>
            (s.fn === 'translate' && (s.x.kind === 'zero' || s.y?.kind === 'zero')) ||
            ((s.fn === 'translateX' || s.fn === 'translateY') && s.d.kind === 'zero'),
        )
      ) {
        out.push('css-zero-length-valid');
      }
      if (h.steps.length >= 2 && h.steps[0]!.fn === 'translate' && h.steps[1]!.fn === 'scale') {
        out.push('non-commutative-order');
      }
      if (h.steps.some((s) => s.fn === 'matrix')) out.push('css-matrix-valid');
      if (h.steps.some((s) => s.fn === 'skew' || s.fn === 'skewX' || s.fn === 'skewY')) out.push('css-skew-xy');
    } else {
      if (h.trailingGarbage) out.push('css-strict-trailing-garbage-null');
      if (h.steps.some((s) => s.fn === 'unknown')) out.push('css-strict-unknown-fn-null');
      if (
        h.steps.some(
          (s) =>
            (s.fn === 'translate' && (s.x.kind === 'bad' || s.y?.kind === 'bad')) ||
            ((s.fn === 'translateX' || s.fn === 'translateY') && s.d.kind === 'bad') ||
            ((s.fn === 'rotate' || s.fn === 'rotateZ' || s.fn === 'skewX' || s.fn === 'skewY') && s.a.kind === 'bad'),
        )
      ) {
        out.push('css-strict-bad-unit-null');
      }
      if (
        h.steps.some(
          (s) =>
            (s.fn === 'matrix' && (s.vals.length !== 6 || s.vals.includes('bad'))) ||
            (s.fn === 'translate3d' && (s.y === null || s.z === null)) ||
            (s.fn === 'scale3d' && (s.sy === null || s.sz === null)),
        )
      ) {
        out.push('css-strict-bad-arity-null');
      }
    }
  }
  if (h.mode === 'rn') {
    if (h.items.some((i) => i.kind === 'skip') && h.items.some((i) => i.kind === 'matrix')) {
      out.push('rn-all-ops-and-skip');
    }
    if (h.items.some((i) => (i.kind === 'translateX' || i.kind === 'translateY') && i.d.kind === 'bad-array')) {
      out.push('rn-non-string-array-px-ignored');
    }
  }
  return out;
}

const matrixConstructed = [
  {
    name: 'null returns null immediately without reading properties',
    enters: ['null-or-unsupported'],
    build: (): MatrixHistory => ({ mode: 'nullish', kind: 'null' }),
  },
  {
    name: 'nullish and plain objects return null',
    enters: ['null-or-unsupported'],
    build: (): MatrixHistory => ({ mode: 'nullish', kind: 'plain-obj' }),
  },
  {
    name: 'whitespace-padded uppercase NONE returns identity',
    enters: ['css-none-identity'],
    build: (): MatrixHistory => ({ mode: 'css-special', text: '  NONE  ' }),
  },
  {
    name: 'unmatched css string returns null',
    enters: ['css-unmatched-null'],
    build: (): MatrixHistory => ({ mode: 'css-special', text: 'bogus' }),
  },
  {
    name: 'translate followed by scale applies left-to-right post-multiplication',
    enters: ['non-commutative-order'],
    build: (): MatrixHistory => ({
      mode: 'css',
      upperCase: false,
      trailingGarbage: false,
      steps: [
        { fn: 'translate', x: { kind: 'px', v: 10 }, y: { kind: 'px', v: 20 }, extra: false },
        { fn: 'scale', sx: 2, sy: 3, extra: false },
      ],
    }),
  },
  {
    name: 'axis helpers translateX, translateY, scaleX, scaleY, and 1-arg translate/scale compose cleanly',
    enters: ['css-zero-length-valid'],
    build: (): MatrixHistory => ({
      mode: 'css',
      upperCase: false,
      trailingGarbage: false,
      steps: [
        { fn: 'translateX', d: { kind: 'px', v: 8 }, extra: false },
        { fn: 'translateY', d: { kind: 'px', v: -6 }, extra: false },
        { fn: 'scaleX', s: 2, extra: false },
        { fn: 'scaleY', s: 0.5, extra: false },
        { fn: 'translate', x: { kind: 'zero' }, y: null, extra: false },
        { fn: 'scale', sx: 1.5, sy: null, extra: false },
      ],
    }),
  },
  {
    name: 'rotate with grad angle unit uses pi/200 radians per grad',
    enters: ['angle-grad'],
    build: (): MatrixHistory => ({
      mode: 'css',
      upperCase: false,
      trailingGarbage: false,
      steps: [{ fn: 'rotate', a: { kind: 'unit', v: 50, unit: 'grad' }, extra: false }],
    }),
  },
  {
    name: 'rotate with rad and turn units',
    enters: ['angle-rad', 'angle-turn'],
    build: (): MatrixHistory => ({
      mode: 'css',
      upperCase: true,
      trailingGarbage: false,
      steps: [
        { fn: 'rotate', a: { kind: 'unit', v: 0.5, unit: 'rad' }, extra: false },
        { fn: 'rotateZ', a: { kind: 'unit', v: 0.125, unit: 'turn' }, extra: false },
      ],
    }),
  },
  {
    name: 'skew with deg and unitless zero angles plus unitless zero translate length',
    enters: ['angle-deg-and-zero', 'css-skew-xy', 'css-zero-length-valid'],
    build: (): MatrixHistory => ({
      mode: 'css',
      upperCase: false,
      trailingGarbage: false,
      steps: [
        { fn: 'translate', x: { kind: 'zero' }, y: { kind: 'px', v: 12 }, extra: false },
        { fn: 'skew', ax: { kind: 'unit', v: 30, unit: 'deg' }, ay: { kind: 'zero' }, extra: false },
        { fn: 'skew', ax: { kind: 'unit', v: 15, unit: 'deg' }, ay: null, extra: false },
        { fn: 'skewX', a: { kind: 'unit', v: 15, unit: 'deg' }, extra: false },
        { fn: 'skewY', a: { kind: 'unit', v: 15, unit: 'deg' }, extra: false },
      ],
    }),
  },
  {
    name: 'valid css matrix 6-tuple and translate3d/scale3d compose cleanly',
    enters: ['css-matrix-valid'],
    build: (): MatrixHistory => ({
      mode: 'css',
      upperCase: false,
      trailingGarbage: false,
      steps: [
        { fn: 'matrix', vals: [1, 0.5, -0.5, 2, 3, -2] },
        { fn: 'translate3d', x: { kind: 'px', v: 4 }, y: { kind: 'px', v: -2 }, z: { kind: 'zero' } },
        { fn: 'scale3d', sx: 2, sy: 0.5, sz: 1 },
      ],
    }),
  },
  {
    name: 'unknown function in css transform list invalidates entire list to null',
    enters: ['css-strict-unknown-fn-null'],
    build: (): MatrixHistory => ({
      mode: 'css',
      upperCase: false,
      trailingGarbage: false,
      steps: [
        { fn: 'translate', x: { kind: 'px', v: 10 }, y: null, extra: false },
        { fn: 'unknown' },
      ],
    }),
  },
  {
    name: 'percentage length or unitless non-zero angle invalidates css transform list to null',
    enters: ['css-strict-bad-unit-null'],
    build: (): MatrixHistory => ({
      mode: 'css',
      upperCase: false,
      trailingGarbage: false,
      steps: [
        { fn: 'translate', x: { kind: 'bad', raw: '50%' }, y: null, extra: false },
        { fn: 'rotate', a: { kind: 'bad', raw: '45' }, extra: false },
      ],
    }),
  },
  {
    name: 'hex scalar 0x10 and invalid 3rd translate3d/scale3d args invalidate css transform list to null',
    enters: ['css-strict-bad-arity-null'],
    build: (): MatrixHistory => ({
      mode: 'css',
      upperCase: false,
      trailingGarbage: false,
      steps: [
        { fn: 'scale', sx: '0x10', sy: null, extra: false },
        { fn: 'matrix', vals: [1, 0, 0, 1] },
      ],
    }),
  },
  {
    name: 'excess arguments on 1-arg and 2-arg css functions invalidate list to null',
    enters: ['css-strict-bad-arity-null'],
    build: (): MatrixHistory => ({
      mode: 'css',
      upperCase: false,
      trailingGarbage: false,
      steps: [
        { fn: 'translate', x: { kind: 'px', v: 10 }, y: { kind: 'px', v: 20 }, extra: true },
        { fn: 'translate3d', x: { kind: 'px', v: 10 }, y: { kind: 'px', v: 20 }, z: null },
      ],
    }),
  },
  {
    name: 'wrong arity matrix or 3d transform invalidates css transform list to null',
    enters: ['css-strict-bad-arity-null'],
    build: (): MatrixHistory => ({
      mode: 'css',
      upperCase: false,
      trailingGarbage: false,
      steps: [
        { fn: 'matrix', vals: [1, 0, 0, 1] },
        { fn: 'translate3d', x: { kind: 'px', v: 10 }, y: { kind: 'px', v: 20 }, z: null },
      ],
    }),
  },
  {
    name: 'trailing garbage after valid transform invalidates css transform list to null',
    enters: ['css-strict-trailing-garbage-null'],
    build: (): MatrixHistory => ({
      mode: 'css',
      upperCase: false,
      trailingGarbage: true,
      steps: [{ fn: 'translate', x: { kind: 'px', v: 10 }, y: null, extra: false }],
    }),
  },
  {
    name: 'bakeTransform composes translate, scale, rotate, and skew in order',
    enters: ['bake-all-four-ops'],
    build: (): MatrixHistory => ({
      mode: 'bake',
      ops: [
        { kind: 1, x: 10, y: 20 },
        { kind: 2, x: 2, y: 0.5 },
        { kind: 3, deg: 30 },
        { kind: 4, ax: 15, ay: 30 },
      ],
    }),
  },
  {
    name: 'bakeTransform ignores unknown op code 5 rather than applying skew',
    enters: ['bake-unknown-op-ignored'],
    build: (): MatrixHistory => ({
      mode: 'bake',
      ops: [{ kind: 5, x: 45, y: 45 }],
    }),
  },
  {
    name: 'RN transform array composes translate, scale, rotate, skew, and matrix while skipping non-objects',
    enters: ['rn-all-ops-and-skip'],
    build: (): MatrixHistory => ({
      mode: 'rn',
      items: [
        { kind: 'skip', v: null },
        { kind: 'translateX', d: { kind: 'num', v: 8 } },
        { kind: 'translateY', d: { kind: 'str', v: 4, suffix: 'px' } },
        { kind: 'scale', s: 2 },
        { kind: 'scaleX', s: 'bad' },
        { kind: 'scaleY', s: 0.5 },
        { kind: 'rotate', a: { kind: 'num', v: 45 } },
        { kind: 'skewX', a: { kind: 'str', v: 30, unit: 'deg' } },
        { kind: 'skewY', a: { kind: 'bad-type' } },
        { kind: 'matrix', vals: [1, 0, 0, 1, 2, 5] },
      ],
    }),
  },
  {
    name: 'RN translateX ignores non-string numeric array [10] instead of coercing via parseFloat',
    enters: ['rn-non-string-array-px-ignored'],
    build: (): MatrixHistory => ({
      mode: 'rn',
      items: [{ kind: 'translateX', d: { kind: 'bad-array' } }],
    }),
  },
];

oracleProperty<MatrixHistory, number[] | null>({
  id: 'style-compose-transform-matrix',
  owns: ['packages/core/src/signal/style-values.js#composeBakeTransformMatrix'],
  law: {
    statement:
      'For every CSS transform string, $$bakeTransform descriptor, React Native transform array, or unsupported value, composeBakeTransformMatrix computes the CSS Transforms Level 1 column-major 2D affine matrix [a, b, c, d, e, f]: empty/whitespace/none CSS strings yield identity, nullish/unsupported values yield null, CSS transform strings enforce CSS Transforms Level 1 whole-list invalidation on unknown functions, bad arity, non-px/percentage lengths, invalid angles, non-finite scalars, or trailing garbage, while $$bakeTransform and RN transform arrays preserve BakeNative Signal/RN wire semantics.',
    authority:
      'CSS Transforms Module Level 1 §6 (Transform Rendering Model), §10.1 (<transform-function> grammar), §14 (Mathematical Description of Transform Functions), & CSS Values and Units Level 4 §7.1 (<angle> and zero <length>/<angle>) for CSS strings; packages/core/src/transform.js for $$bakeTransform and RN transform arrays.',
    limits:
      'Matrix entries are compared to 1e-6; skew angles are kept away from ±90deg asymptotes; percentage translate offsets and 3D perspective return null so callers fall back to layout-aware CSS resolution.',
  },
  histories: {
    arbitrary: matrixArb,
    states: [...MATRIX_STATES],
    runs: 100,
    fixedSeeds: [20261210],
    constructed: matrixConstructed,
  },
  work: { ratio: 1.05 },
  model: modelMatrix,
  reached: matrixReached,
  driver(h, observe) {
    try {
      let input: unknown;
      if (h.mode === 'nullish') {
        input = h.kind === 'null' ? null : h.kind === 'undefined' ? undefined : h.kind === 'number' ? 123 : { foo: 1 };
      } else if (h.mode === 'bake') {
        input = { $$bakeTransform: flattenBakeOps(h.ops) };
      } else if (h.mode === 'css-special') {
        input = h.text;
      } else if (h.mode === 'css') {
        input = buildCssTransformString(h.steps, h.upperCase, h.trailingGarbage);
      } else {
        input = buildRnTransformArray(h.items);
      }
      const res = composeBakeTransformMatrix(input);
      observe('matrix', res === null ? null : res.map(round6));
    } catch (error) {
      observe('error', error instanceof Error ? { name: error.name, message: error.message } : String(error));
    }
  },
  check(_h, obs, expected) {
    return (
      differs(
        'error',
        'style-compose-transform-matrix',
        valueAt(obs, 'error'),
        undefined,
        'composeBakeTransformMatrix threw',
      ) ??
      differs('matrix', 'style-compose-transform-matrix', valueAt(obs, 'matrix'), expected) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'parses grad angles as radians because grad ends with rad',
      law: 'style-compose-transform-matrix',
      history: { constructed: 'rotate with grad angle unit uses pi/200 radians per grad' },
      corrupt: (trace) => {
        const c = round6(Math.cos(50));
        const s = round6(Math.sin(50));
        return swap(trace, 'matrix', () => [c, s, round6(-s), c, 0, 0]);
      },
    },
    {
      name: 'multiplies transforms in reverse order (scale before translate)',
      law: 'style-compose-transform-matrix',
      history: { constructed: 'translate followed by scale applies left-to-right post-multiplication' },
      corrupt: (trace) => swap(trace, 'matrix', () => [2, 0, 0, 3, 20, 60]),
    },
    {
      name: 'silently ignores unknown perspective() instead of invalidating CSS transform list',
      law: 'style-compose-transform-matrix',
      history: { constructed: 'unknown function in css transform list invalidates entire list to null' },
      corrupt: (trace) => swap(trace, 'matrix', () => [1, 0, 0, 1, 10, 0]),
    },
  ],
});
