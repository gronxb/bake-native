/*
The upstream WPT CSS conformance importer extracts declarative W3C test assertions
from WPT HTML files into checked-in JSON fixtures. This oracle owns script selection,
assertion extraction, and deterministic fixture assembly in
tools/conformance/wpt-css-extract.ts.

```ts
extractInlineScripts('<script src="a.js">x()</script><script>y()</script>') // → ['y()']
extractWptCssCasesFromHtml(html, 'f.html', new Set(['Color'])) // → deduped allowlisted cases
buildSpecFixture('css-color', sha, cases) // → sorted deduped fixture with exact counts
```

An HTML file can carry `<script src="...">fallback()</script>`, non-JavaScript data
scripts (`type="application/json"`), mixed-case property names, duplicate calls, or
browser-only DOM lines after declarative calls. A naive regex over raw HTML picks up
external scripts or drops loops; a naive VM sandbox crashes on `document` or keeps
unlisted properties.

The pipeline has three stages: inline script selection, sandboxed assertion extraction
filtered by an ASCII-lowercased property allowlist, and deterministic fixture sorting
and counting.

Decision by gronxb, 2026-12-19.
For every HTML string, `extractInlineScripts` returns only non-blank `<script>` bodies
without a `src` attribute and with an empty or JavaScript `type` attribute, in order.
For every WPT HTML file and property allowlist, `extractWptCssCasesFromHtml` extracts
allowlisted non-blank `valid`, `invalid`, `computed`, and shorthand assertions (with
normalized `expected` omitted on `invalid`), deduplicated by `(kind, property, value)`
in first-seen order, surviving unknown browser globals and late throws.
For every spec, commit SHA, and case array, `buildSpecFixture` deduplicates by
`(kind, property, value)`, sorts by `(source, kind, property, value)`, and computes
exact `total`, `valid`, `invalid`, and `computed` counts with BSD-3-Clause metadata.

The model builds each HTML document or case list from structured test entries so it
knows the exact expected scripts, extracted cases, and fixture independently of
production's regexes, VM sandbox, and comparator. Histories cover external/data/blank
scripts, uppercase/quoted `type` attributes, mixed-case allowlists, single/multi/mixed
`expected` arrays, `test(...)` wrappers, unknown DOM globals, throwing tails, and
unsorted duplicate fixture inputs. Limits: script execution is bounded by the VM
timeout and does not model full browser layout or CSSOM APIs beyond WPT's declarative
test helpers.
*/
import { differs, oracleProperty, pass, type Observation } from '@tanstack/oracles';
import fc from 'fast-check';
import {
  buildSpecFixture,
  extractInlineScripts,
  extractWptCssCasesFromHtml,
  type ExtractedWptCase,
  type UpstreamSpecFixture,
  type WptCaseKind,
} from './wpt-css-extract.ts';

const authority = 'Decision by gronxb, 2026-12-19 — upstream WPT CSS conformance pipeline';

// ---------------------------------------------------------------------------
// Law 1: extractInlineScripts
// ---------------------------------------------------------------------------

type ScriptTagSpec = {
  attrs: string;
  body: string;
  isExternal: boolean;
  isJsType: boolean;
  isBlank: boolean;
};

type ScriptsInput = { tags: ScriptTagSpec[]; prefix: string; suffix: string };

const scriptTagArb: fc.Arbitrary<ScriptTagSpec> = fc.oneof(
  fc.record({
    attrs: fc.constantFrom('', ' type="text/javascript"', " type='application/javascript'", ' type=MODULE', ' defer'),
    body: fc.constantFrom('first();', 'second();', 'test_valid_value("color", "red");', 'const x = 1;'),
    isExternal: fc.constant(false),
    isJsType: fc.constant(true),
    isBlank: fc.constant(false),
  }),
  fc.record({
    attrs: fc.constantFrom(' src="testharness.js"', ' SRC=/resources/a.js', ' src="a.js"'),
    body: fc.constantFrom('test_valid_value("color", "red");', 'ignored()'),
    isExternal: fc.constant(true),
    isJsType: fc.constant(true),
    isBlank: fc.constant(false),
  }),
  fc.record({
    attrs: fc.constantFrom(' type="application/json"', " type='text/plain'", ' type=importmap'),
    body: fc.constantFrom('{"k": 1}', '{"a":1}'),
    isExternal: fc.constant(false),
    isJsType: fc.constant(false),
    isBlank: fc.constant(false),
  }),
  fc.record({
    attrs: fc.constant(''),
    body: fc.constantFrom('', '   \n\t  ', '   \n '),
    isExternal: fc.constant(false),
    isJsType: fc.constant(true),
    isBlank: fc.constant(true),
  }),
);

function renderScriptsHtml(input: ScriptsInput): string {
  const middle = input.tags.map((t) => `<script${t.attrs}>${t.body}</script>`).join('\n');
  return `${input.prefix}${middle}${input.suffix}`;
}

oracleProperty<ScriptsInput, string[]>({
  id: 'wpt-extract-inline-scripts',
  owns: ['tools/conformance/wpt-css-extract.ts#extractInlineScripts'],
  law: {
    statement:
      'For every HTML string, extractInlineScripts returns only non-blank script bodies without src and with empty or JavaScript type, in order.',
    authority,
    limits: 'Well-formed <script>...</script> tags without nested literal </script> inside strings.',
  },
  histories: {
    arbitrary: fc.record({
      tags: fc.array(scriptTagArb, { minLength: 0, maxLength: 6 }),
      prefix: fc.constantFrom('', '<!doctype html>', '<p>none</p>'),
      suffix: fc.constantFrom('', '</body>', '</html>'),
    }),
    fixedSeeds: [20261219],
    runs: 80,
    states: ['empty', 'inline-js', 'external-src', 'non-js-type', 'blank-body'],
    constructed: [
      { name: 'no-scripts', enters: ['empty'], build: () => ({ tags: [], prefix: '<p>none</p>', suffix: '' }) },
      {
        name: 'mixed-tags',
        enters: ['inline-js', 'external-src', 'non-js-type', 'blank-body'],
        build: () => ({
          prefix: '<!doctype html>',
          suffix: '</html>',
          tags: [
            { attrs: ' src="a.js"', body: 'ignored()', isExternal: true, isJsType: true, isBlank: false },
            { attrs: ' type="application/json"', body: '{"a":1}', isExternal: false, isJsType: false, isBlank: false },
            { attrs: '', body: '   \n ', isExternal: false, isJsType: true, isBlank: true },
            {
              attrs: " type='application/javascript'",
              body: 'first();',
              isExternal: false,
              isJsType: true,
              isBlank: false,
            },
            { attrs: ' type=MODULE', body: 'second();', isExternal: false, isJsType: true, isBlank: false },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  reached: ({ tags }) => {
    const out: string[] = [];
    if (tags.length === 0) out.push('empty');
    if (tags.some((t) => !t.isExternal && t.isJsType && !t.isBlank)) out.push('inline-js');
    if (tags.some((t) => t.isExternal)) out.push('external-src');
    if (tags.some((t) => !t.isJsType)) out.push('non-js-type');
    if (tags.some((t) => t.isBlank)) out.push('blank-body');
    return out;
  },
  driver: (input, observe) => {
    try {
      observe('scripts', extractInlineScripts(renderScriptsHtml(input)));
    } catch (error) {
      observe('error', String(error));
    }
  },
  model: ({ tags }) => tags.filter((t) => !t.isExternal && t.isJsType && !t.isBlank).map((t) => t.body),
  check: (_input, trace, expected) => {
    const first = trace[0];
    if (first?.checkpoint !== 'scripts') return differs('scripts', 'inline-scripts', first, expected) ?? pass;
    return differs('scripts', 'inline-scripts', first.value, expected) ?? pass;
  },
  calibrations: [
    {
      name: 'included external script',
      law: 'inline-scripts',
      history: { constructed: 'mixed-tags' },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: ['ignored()', ...(o.value as string[])] })),
    },
  ],
});

// ---------------------------------------------------------------------------
// Law 2: extractWptCssCasesFromHtml
// ---------------------------------------------------------------------------

type CallSpec = {
  fn: 'test_valid_value' | 'test_invalid_value' | 'test_computed_value' | 'test_shorthand_value';
  property: unknown;
  value: unknown;
  expected?: unknown;
  inTestWrapper?: boolean;
};

type ExtractInput = {
  sourceFile: string;
  allowlist: string[];
  calls: CallSpec[];
  includeDomNoise: boolean;
  includeThrowingTail: boolean;
  includeExternalTrap: boolean;
};

const PROPS = ['color', 'padding-left', 'margin', 'display', 'unsupported-prop'];
const VALS = ['red', 'blue', 'green', 'bad', '10px', '4px', '1px', 'auto', 'flex', '   '];

const callArb: fc.Arbitrary<CallSpec> = fc.record({
  fn: fc.constantFrom(
    'test_valid_value' as const,
    'test_invalid_value' as const,
    'test_computed_value' as const,
    'test_shorthand_value' as const,
  ),
  property: fc.oneof(
    fc.constantFrom('color', 'COLOR', ' COLOR ', 'Padding-Left', 'padding-left', 'margin', 'unsupported-prop', '  '),
    fc.constantFrom(42 as unknown, 123 as unknown),
  ),
  value: fc.oneof(fc.constantFrom(...VALS), fc.constant(null as unknown)),
  expected: fc.oneof(
    fc.constant(undefined),
    fc.constantFrom('rgb(255, 0, 0)', '10px', 'dup', 'ignored'),
    fc.array(fc.oneof(fc.constantFrom('a', 'b', 'single', 'r1', 'r2', 'only-str'), fc.constantFrom(1, 2, 123)), {
      minLength: 1,
      maxLength: 3,
    }) as fc.Arbitrary<unknown>,
    fc.constant(99 as unknown),
  ),
  inTestWrapper: fc.boolean(),
});

function renderCallJs(call: CallSpec): string {
  const args = [JSON.stringify(call.property), JSON.stringify(call.value)];
  if (call.expected !== undefined) args.push(JSON.stringify(call.expected));
  const stmt = `${call.fn}(${args.join(', ')});`;
  return call.inTestWrapper ? `test(() => { ${stmt} });` : stmt;
}

function renderExtractHtml(input: ExtractInput): string {
  const lines: string[] = [];
  if (input.includeDomNoise) {
    lines.push("'use strict';");
    lines.push('document.getElementById("target").style.color = "blue";');
    lines.push('const _tmp = "" + unknownGlobal.deepCall(1, 2) + window.otherGlobal.foo();');
    lines.push('if (Math.max(2, 5) !== 5) throw new Error("broken-builtin");');
    lines.push('test(() => { throw new Error("dom"); });');
    lines.push('test("not-a-fn");');
  }
  for (const c of input.calls) lines.push(renderCallJs(c));
  if (input.includeThrowingTail) {
    lines.push('throw new Error("late-browser-error");');
  }
  const external = input.includeExternalTrap ? '<script src="trap.js">test_valid_value("color", "trap");</script>' : '';
  return `${external}<script>\n${lines.join('\n')}\n</script>`;
}

function expectedKindOf(fn: CallSpec['fn']): WptCaseKind {
  if (fn === 'test_invalid_value') return 'invalid';
  if (fn === 'test_computed_value') return 'computed';
  return 'valid';
}

function modelNormalizeExpected(fn: CallSpec['fn'], raw: unknown): string | string[] | undefined {
  if (fn === 'test_invalid_value' || fn === 'test_shorthand_value') return undefined;
  if (typeof raw === 'string') return raw;
  if (!Array.isArray(raw)) return undefined;
  const strings = raw.filter((x): x is string => typeof x === 'string');
  if (strings.length === 0) return undefined;
  return strings.length === 1 ? strings[0] : strings;
}

oracleProperty<ExtractInput, ExtractedWptCase[]>({
  id: 'wpt-extract-html-cases',
  owns: ['tools/conformance/wpt-css-extract.ts#extractWptCssCasesFromHtml'],
  law: {
    statement:
      'For every WPT HTML file and property allowlist, extractWptCssCasesFromHtml returns deduplicated allowlisted non-blank assertions with normalized expected values, surviving unknown globals and late throws.',
    authority,
    limits: 'Deterministic declarative WPT helper calls inside inline JavaScript scripts.',
  },
  histories: {
    arbitrary: fc.record({
      sourceFile: fc.constantFrom(
        'f.html',
        'css/css-color/parsing/all.html',
        'css/css-box/parsing/margin-invalid.html',
      ),
      allowlist: fc.array(fc.constantFrom('Color', ' Color ', 'padding-left', 'margin', '  '), {
        minLength: 0,
        maxLength: 4,
      }),
      calls: fc.array(callArb, { minLength: 0, maxLength: 10 }),
      includeDomNoise: fc.boolean(),
      includeThrowingTail: fc.boolean(),
      includeExternalTrap: fc.boolean(),
    }),
    fixedSeeds: [20261219],
    runs: 80,
    states: ['empty-allowlist', 'dedup', 'expected-array', 'dom-noise', 'late-throw', 'shorthand'],
    constructed: [
      {
        name: 'empty-allowlist',
        enters: ['empty-allowlist'],
        build: () => ({
          sourceFile: 'f.html',
          allowlist: ['  '],
          calls: [
            { fn: 'test_valid_value', property: 'color', value: 'red', expected: undefined, inTestWrapper: false },
            { fn: 'test_valid_value', property: '  ', value: 'red', expected: undefined, inTestWrapper: false },
          ],
          includeDomNoise: false,
          includeThrowingTail: false,
          includeExternalTrap: false,
        }),
      },
      {
        name: 'full-features',
        enters: ['dedup', 'expected-array', 'dom-noise', 'late-throw', 'shorthand'],
        build: () => ({
          sourceFile: 'css/css-color/parsing/all.html',
          allowlist: [' Color ', 'padding-left', 'margin'],
          calls: [
            { fn: 'test_valid_value', property: 'COLOR', value: 'red', expected: ['r1', 'r2'], inTestWrapper: false },
            { fn: 'test_valid_value', property: 'color', value: 'red', expected: 'dup', inTestWrapper: false },
            { fn: 'test_valid_value', property: 'color', value: 'blue', expected: ['single'], inTestWrapper: false },
            { fn: 'test_valid_value', property: 'color', value: 'green', expected: [1, 2], inTestWrapper: false },
            { fn: 'test_invalid_value', property: 'color', value: 'bad', expected: 'ignored', inTestWrapper: false },
            {
              fn: 'test_computed_value',
              property: 'padding-left',
              value: '10px',
              expected: '10px',
              inTestWrapper: false,
            },
            { fn: 'test_shorthand_value', property: 'margin', value: '4px', expected: undefined, inTestWrapper: true },
            {
              fn: 'test_valid_value',
              property: 'unsupported-prop',
              value: '1px',
              expected: undefined,
              inTestWrapper: false,
            },
            { fn: 'test_valid_value', property: 'color', value: '   ', expected: undefined, inTestWrapper: false },
            { fn: 'test_valid_value', property: 123, value: 'red', expected: undefined, inTestWrapper: false },
          ],
          includeDomNoise: true,
          includeThrowingTail: true,
          includeExternalTrap: true,
        }),
      },
    ],
  },
  resolve: (h) => h,
  reached: (h) => {
    const out: string[] = [];
    const allow = new Set(h.allowlist.map((p) => p.trim().toLowerCase()).filter(Boolean));
    if (allow.size === 0) out.push('empty-allowlist');
    const keys = new Set<string>();
    for (const c of h.calls) {
      if (typeof c.property === 'string' && typeof c.value === 'string') {
        const k = `${expectedKindOf(c.fn)}\0${c.property.trim().toLowerCase()}\0${c.value}`;
        if (keys.has(k)) out.push('dedup');
        keys.add(k);
      }
      if (Array.isArray(c.expected)) out.push('expected-array');
      if (c.fn === 'test_shorthand_value') out.push('shorthand');
    }
    if (h.includeDomNoise) out.push('dom-noise');
    if (h.includeThrowingTail) out.push('late-throw');
    return [...new Set(out)];
  },
  driver: (input, observe) => {
    try {
      const html = renderExtractHtml(input);
      observe('cases', extractWptCssCasesFromHtml(html, input.sourceFile, new Set(input.allowlist)));
    } catch (error) {
      observe('error', String(error));
    }
  },
  model: (input) => {
    const allow = new Set(input.allowlist.map((p) => p.trim().toLowerCase()).filter(Boolean));
    if (allow.size === 0) return [];
    const seen = new Set<string>();
    const out: ExtractedWptCase[] = [];
    for (const c of input.calls) {
      if (typeof c.property !== 'string' || typeof c.value !== 'string') continue;
      const prop = c.property.trim().toLowerCase();
      if (!allow.has(prop)) continue;
      if (c.value.trim().length === 0) continue;
      const kind = expectedKindOf(c.fn);
      const key = `${kind}\0${prop}\0${c.value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const expected = modelNormalizeExpected(c.fn, c.expected);
      const entry: ExtractedWptCase = { kind, property: prop, value: c.value, source: input.sourceFile };
      if (expected !== undefined) entry.expected = expected;
      out.push(entry);
    }
    return out;
  },
  check: (_input, trace, expected) => {
    const first = trace[0];
    if (first?.checkpoint !== 'cases') return differs('cases', 'extract', first, expected) ?? pass;
    return differs('cases', 'extract', first.value, expected) ?? pass;
  },
  calibrations: [
    {
      name: 'kept disallowed property',
      law: 'extract',
      history: { constructed: 'full-features' },
      corrupt: (trace) =>
        trace.map((o) => ({
          ...o,
          value: [
            ...(o.value as ExtractedWptCase[]),
            { kind: 'valid', property: 'unsupported-prop', value: '1px', source: 'css/css-color/parsing/all.html' },
          ],
        })),
    },
    {
      name: 'kept invalid expected field',
      law: 'extract',
      history: { constructed: 'full-features' },
      corrupt: (trace) =>
        trace.map((o) => ({
          ...o,
          value: (o.value as ExtractedWptCase[]).map((c) => (c.kind === 'invalid' ? { ...c, expected: 'ignored' } : c)),
        })),
    },
  ],
});

// ---------------------------------------------------------------------------
// Law 3: buildSpecFixture
// ---------------------------------------------------------------------------

type FixtureInput = {
  spec: string;
  wptSha: string;
  cases: ExtractedWptCase[];
};

const extractedCaseArb: fc.Arbitrary<ExtractedWptCase> = fc.record({
  kind: fc.constantFrom('valid' as const, 'invalid' as const, 'computed' as const),
  property: fc.constantFrom(...PROPS.slice(0, 4)),
  value: fc.constantFrom('red', 'blue', 'amber', 'bad', '2px', '10px', 'auto', '0'),
  source: fc.constantFrom('a.html', 'b.html'),
});

oracleProperty<FixtureInput, UpstreamSpecFixture>({
  id: 'wpt-build-spec-fixture',
  owns: ['tools/conformance/wpt-css-extract.ts#buildSpecFixture'],
  law: {
    statement:
      'For every spec, commit SHA, and case array, buildSpecFixture deduplicates by (kind, property, value), sorts by (source, kind, property, value), and computes exact counts and metadata.',
    authority,
    limits: 'Pure in-memory JSON fixture construction.',
  },
  histories: {
    arbitrary: fc.record({
      spec: fc.constantFrom('css-color', 'css-flexbox'),
      wptSha: fc.constantFrom('abc', 'deadbeef', 'df1ebcf9d013325feb6d4868180aec11cb851f38'),
      cases: fc.array(extractedCaseArb, { minLength: 0, maxLength: 10 }),
    }),
    fixedSeeds: [20261219],
    runs: 80,
    states: ['empty', 'has-duplicates', 'multi-source', 'all-kinds'],
    constructed: [
      {
        name: 'empty',
        enters: ['empty'],
        build: () => ({ spec: 'css-color', wptSha: 'abc', cases: [] }),
      },
      {
        name: 'unsorted-with-dups',
        enters: ['has-duplicates', 'multi-source', 'all-kinds'],
        build: () => ({
          spec: 'css-flexbox',
          wptSha: 'deadbeef',
          cases: [
            { kind: 'valid', property: 'margin', value: '2px', source: 'b.html' },
            { kind: 'invalid', property: 'color', value: 'bad', source: 'a.html' },
            { kind: 'computed', property: 'color', value: 'red', source: 'a.html' },
            { kind: 'valid', property: 'color', value: 'blue', source: 'a.html' },
            { kind: 'valid', property: 'color', value: 'amber', source: 'a.html' },
            { kind: 'valid', property: 'margin', value: '2px', source: 'a.html' },
          ],
        }),
      },
    ],
  },
  resolve: (h) => h,
  reached: ({ cases }) => {
    const out: string[] = [];
    if (cases.length === 0) out.push('empty');
    const keys = new Set<string>();
    const sources = new Set<string>();
    const kinds = new Set<WptCaseKind>();
    for (const c of cases) {
      const k = `${c.kind}\0${c.property}\0${c.value}`;
      if (keys.has(k)) out.push('has-duplicates');
      keys.add(k);
      sources.add(c.source);
      kinds.add(c.kind);
    }
    if (sources.size > 1) out.push('multi-source');
    if (kinds.size === 3) out.push('all-kinds');
    return [...new Set(out)];
  },
  driver: (input, observe) => {
    try {
      observe('fixture', buildSpecFixture(input.spec, input.wptSha, input.cases));
    } catch (error) {
      observe('error', String(error));
    }
  },
  model: ({ spec, wptSha, cases }) => {
    const map = new Map<string, ExtractedWptCase>();
    for (const c of cases) {
      const k = `${c.kind}\0${c.property}\0${c.value}`;
      if (!map.has(k)) map.set(k, c);
    }
    const sorted = [...map.values()].sort(
      (a, b) =>
        a.source.localeCompare(b.source) ||
        a.kind.localeCompare(b.kind) ||
        a.property.localeCompare(b.property) ||
        a.value.localeCompare(b.value),
    );
    return {
      $comment: `Extracted from upstream web-platform-tests/wpt (css/${spec}/parsing/) at ${wptSha}. Do not hand-edit; regenerate with pnpm conformance:wpt-css:import.`,
      license: 'BSD-3-Clause',
      wptSha,
      spec,
      counts: {
        total: sorted.length,
        valid: sorted.filter((c) => c.kind === 'valid').length,
        invalid: sorted.filter((c) => c.kind === 'invalid').length,
        computed: sorted.filter((c) => c.kind === 'computed').length,
      },
      cases: sorted,
    };
  },
  check: (_input, trace, expected) => {
    const first = trace[0];
    if (first?.checkpoint !== 'fixture') return differs('fixture', 'fixture', first, expected) ?? pass;
    return differs('fixture', 'fixture', first.value, expected) ?? pass;
  },
  calibrations: [
    {
      name: 'wrong valid count',
      law: 'fixture',
      history: { constructed: 'unsorted-with-dups' },
      corrupt: (trace) =>
        trace.map((o) => {
          const f = o.value as UpstreamSpecFixture;
          return { ...o, value: { ...f, counts: { ...f.counts, valid: f.counts.valid + 1 } } };
        }),
    },
  ],
});
