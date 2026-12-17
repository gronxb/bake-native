/*
This oracle owns WHATWG Fetch `Headers` initialization, mutation, normalization, and iteration
parity in `packages/core/src/web-headers.js`. It observes `new Headers(init)` and every public
method (`append`, `set`, `delete`, `get`, `has`, `getSetCookie`, `entries`, `keys`, `values`,
`forEach`) on an isolated `installWebHeaders` sandbox.

```ts
new Headers([['X-Foo', '  a  '], ['x-foo', 'b']]).get('X-FOO') // → 'a, b'
new Headers([['Set-Cookie', 'a=1'], ['set-cookie', 'b=2']]).getSetCookie() // → ['a=1', 'b=2']
new Headers().append('bad name', 'v') // → throws TypeError
new Headers().set('x-a', 'bad\nval') // → throws TypeError
```

`Set-Cookie` breaks the simple map mental model: appending `X-Foo` twice folds both into a single
comma-joined entry `['x-foo', 'a, b']`, whereas appending `Set-Cookie` twice keeps two distinct
pairs in `entries()`, `keys()`, `values()`, `forEach()`, and `getSetCookie()` while `get('set-cookie')`
still joins them with `', '` and `set('Set-Cookie', ...)` collapses every prior cookie into one.

Three moving parts govern the contract. Normalization validates names as ASCII HTTP tokens (folded
to lowercase), validates values as ByteStrings with no interior NUL/CR/LF, and trims leading and
trailing HTTP whitespace (`\t`, `\n`, `\r`, `' '`). Storage folds all ordinary headers into one
comma-separated list per lowercase name while preserving individual `set-cookie` entries in
insertion order. Iteration (`entries`, `keys`, `values`, `forEach`) yields pairs sorted
lexicographically by lowercase header name.

Law (`headers-mutation-parity`): For every sequence of `Headers` initialization and operations over
valid and invalid header names and values (including `Set-Cookie`, whitespace trimming,
case-insensitivity, empty values, NUL/CR/LF invalid values, and invalid token characters),
BakeNative `Headers` produces the exact same observable return values, sorted pair order,
`getSetCookie()` list, and `TypeError` outcomes as Node's native WHATWG `Headers` (WHATWG Fetch
Standard §2.2.2 Headers).

The model runs the exact same history against Node's native `globalThis.Headers` without importing
production code. The driver runs the history against a fresh `installWebHeaders` sandbox and records
only plain serializable data (`init`, per-step return values or error names, and the final
`entries`/`keys`/`values`/`getSetCookie`/`forEach` snapshot). Constructed histories force all five
required states (`set-cookie-multi`, `case-fold-combine`, `invalid-name-or-value`,
`delete-and-readd`, `empty-init`).

Limits: Request/response/immutable header guards are internal to `web-fetch.js` and are not exposed
by `new Headers(init)`; custom hostile JS iterators and `toString` getters with side effects are
covered in `web-headers.test.ts`.
*/
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { Observation } from '@tanstack/oracles';
import { installWebHeaders } from './web-headers.js';

type Pair = [string, string];

type HeaderInitSpec =
  | { kind: 'none' }
  | { kind: 'empty-array' }
  | { kind: 'empty-record' }
  | { kind: 'pairs'; entries: Pair[] }
  | { kind: 'record'; entries: Pair[] }
  | { kind: 'copy'; entries: Pair[] }
  | { kind: 'invalid-null' }
  | { kind: 'invalid-primitive' }
  | { kind: 'invalid-short-pair' }
  | { kind: 'invalid-long-pair' }
  | { kind: 'invalid-non-seq-item' };

type HeaderOp =
  | { op: 'append'; name: string; value: string }
  | { op: 'set'; name: string; value: string }
  | { op: 'delete'; name: string }
  | { op: 'get'; name: string }
  | { op: 'has'; name: string }
  | { op: 'getSetCookie' }
  | { op: 'entries' }
  | { op: 'keys' }
  | { op: 'values' }
  | { op: 'forEach' }
  | { op: 'missing-arg'; method: 'append' | 'set' | 'delete' | 'get' | 'has' | 'forEach' };

interface History {
  init: HeaderInitSpec;
  ops: HeaderOp[];
}

type Outcome<T> = { ok: true; value: T } | { ok: false; error: string };

interface FinalSnapshot {
  entries: Pair[];
  keys: string[];
  values: string[];
  setCookies: string[];
  forEachPairs: Pair[];
}

interface Expected {
  init: Outcome<null>;
  steps: Outcome<unknown>[];
  final: FinalSnapshot | null;
}

type HeadersCtorLike = new (init?: unknown) => {
  append(name: string, value: string): void;
  set(name: string, value: string): void;
  delete(name: string): void;
  get(name: string): string | null;
  has(name: string): boolean;
  getSetCookie(): string[];
  entries(): IterableIterator<[string, string]>;
  keys(): IterableIterator<string>;
  values(): IterableIterator<string>;
  forEach(cb: (value: string, key: string, parent: unknown) => void): void;
};

function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

function buildInitArg(HeadersCtor: HeadersCtorLike, spec: HeaderInitSpec): unknown {
  switch (spec.kind) {
    case 'none':
      return undefined;
    case 'empty-array':
      return [];
    case 'empty-record':
      return {};
    case 'pairs':
      return spec.entries.map(([k, v]) => [k, v]);
    case 'record': {
      const rec: Record<string, string> = {};
      for (const [k, v] of spec.entries) rec[k] = v;
      return rec;
    }
    case 'copy': {
      const src = new HeadersCtor();
      for (const [k, v] of spec.entries) src.append(k, v);
      return src;
    }
    case 'invalid-null':
      return null;
    case 'invalid-primitive':
      return 42;
    case 'invalid-short-pair':
      return [['x-only-key']];
    case 'invalid-long-pair':
      return [['x-a', '1', 'extra']];
    case 'invalid-non-seq-item':
      return [123];
  }
}

function runHeadersHistory(HeadersCtor: HeadersCtorLike, h: History): Expected {
  let headers: InstanceType<HeadersCtorLike>;
  try {
    const arg = buildInitArg(HeadersCtor, h.init);
    headers = arg === undefined && h.init.kind === 'none' ? new HeadersCtor() : new HeadersCtor(arg);
  } catch (error) {
    return { init: { ok: false, error: errorNameOf(error) }, steps: [], final: null };
  }

  const steps: Outcome<unknown>[] = [];
  for (const step of h.ops) {
    try {
      switch (step.op) {
        case 'append':
          headers.append(step.name, step.value);
          steps.push({ ok: true, value: null });
          break;
        case 'set':
          headers.set(step.name, step.value);
          steps.push({ ok: true, value: null });
          break;
        case 'delete':
          headers.delete(step.name);
          steps.push({ ok: true, value: null });
          break;
        case 'get':
          steps.push({ ok: true, value: headers.get(step.name) });
          break;
        case 'has':
          steps.push({ ok: true, value: headers.has(step.name) });
          break;
        case 'getSetCookie':
          steps.push({ ok: true, value: headers.getSetCookie() });
          break;
        case 'entries':
          steps.push({ ok: true, value: [...headers.entries()] });
          break;
        case 'keys':
          steps.push({ ok: true, value: [...headers.keys()] });
          break;
        case 'values':
          steps.push({ ok: true, value: [...headers.values()] });
          break;
        case 'forEach': {
          const collected: Pair[] = [];
          headers.forEach((value, key, parent) => {
            collected.push([key, parent === headers ? value : '__wrong_parent__']);
          });
          steps.push({ ok: true, value: collected });
          break;
        }
        case 'missing-arg': {
          const fn = (headers as unknown as Record<string, (...args: unknown[]) => unknown>)[step.method]!;
          if (step.method === 'append' || step.method === 'set') fn.call(headers, 'x-a');
          else fn.call(headers);
          steps.push({ ok: true, value: null });
          break;
        }
      }
    } catch (error) {
      steps.push({ ok: false, error: errorNameOf(error) });
    }
  }

  const forEachPairs: Pair[] = [];
  headers.forEach((value, key, parent) => {
    forEachPairs.push([key, parent === headers ? value : '__wrong_parent__']);
  });

  return {
    init: { ok: true, value: null },
    steps,
    final: {
      entries: [...headers.entries()],
      keys: [...headers.keys()],
      values: [...headers.values()],
      setCookies: headers.getSetCookie(),
      forEachPairs,
    },
  };
}

// ---- The model: Node's native WHATWG Headers. ----

const NativeHeaders = globalThis.Headers as unknown as HeadersCtorLike;

function model(h: History): Expected {
  return runHeadersHistory(NativeHeaders, h);
}

// ---- The histories (strictly invertible arbitraries). ----

const validNameArb = fc.constantFrom(
  'Set-Cookie',
  'SET-COOKIE',
  'set-cookie',
  'Content-Type',
  'content-type',
  'X-Custom',
  'x-custom',
  'X-CUSTOM',
  'Accept',
  'accept',
  'Cache-Control',
  'X-Alpha',
  'x-alpha',
  'X-AZaz09',
  "X-Token-!#$%&'*+-.^_`|~09",
);

const invalidNameArb = fc.constantFrom('', 'bad name', 'a:b', 'x-\u00e9', 'x-\u0100', 'a\nb', 'a\x00b', 'x/y', 'x(y)');

const asciiStringArb = fc.string({ unit: 'binary-ascii', minLength: 0, maxLength: 24 });

const headerNameArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 6, arbitrary: validNameArb },
  { weight: 2, arbitrary: invalidNameArb },
  { weight: 1, arbitrary: asciiStringArb },
);

const validValueArb = fc.constantFrom(
  '',
  'text/plain',
  'application/json',
  'a=1; Path=/',
  'b=2; HttpOnly',
  'c=3; Secure',
  '  padded  ',
  '\t\r\n trimmed \r\n\t',
  'mid\ttab',
  'latin1-\u00ff',
  'v1',
  'v2',
);

const invalidValueArb = fc.constantFrom('a\x00b', '\x00', 'a\nb', 'a\rb', 'bad\u0100val');

const headerValueArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 6, arbitrary: validValueArb },
  { weight: 2, arbitrary: invalidValueArb },
  { weight: 1, arbitrary: asciiStringArb },
);

const pairArb: fc.Arbitrary<Pair> = fc.tuple(headerNameArb, headerValueArb);

const initArb: fc.Arbitrary<HeaderInitSpec> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant<'none'>('none') }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant<'empty-array'>('empty-array') }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant<'empty-record'>('empty-record') }) },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant<'pairs'>('pairs'),
      entries: fc.array(pairArb, { minLength: 0, maxLength: 4 }),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant<'record'>('record'),
      entries: fc.array(pairArb, { minLength: 0, maxLength: 4 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'copy'>('copy'),
      entries: fc.array(fc.tuple(validNameArb, validValueArb), { minLength: 0, maxLength: 3 }),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'invalid-null'>('invalid-null') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'invalid-primitive'>('invalid-primitive') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'invalid-short-pair'>('invalid-short-pair') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'invalid-long-pair'>('invalid-long-pair') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'invalid-non-seq-item'>('invalid-non-seq-item') }) },
);

const opArb: fc.Arbitrary<HeaderOp> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({ op: fc.constant<'append'>('append'), name: headerNameArb, value: headerValueArb }),
  },
  {
    weight: 4,
    arbitrary: fc.record({ op: fc.constant<'set'>('set'), name: headerNameArb, value: headerValueArb }),
  },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'delete'>('delete'), name: headerNameArb }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'get'>('get'), name: headerNameArb }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'has'>('has'), name: headerNameArb }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'getSetCookie'>('getSetCookie') }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant<'entries'>('entries') }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant<'keys'>('keys') }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant<'values'>('values') }) },
  { weight: 1, arbitrary: fc.record({ op: fc.constant<'forEach'>('forEach') }) },
  {
    weight: 1,
    arbitrary: fc.record({
      op: fc.constant<'missing-arg'>('missing-arg'),
      method: fc.constantFrom<'append' | 'set' | 'delete' | 'get' | 'has' | 'forEach'>(
        'append',
        'set',
        'delete',
        'get',
        'has',
        'forEach',
      ),
    }),
  },
);

const arbitrary: fc.Arbitrary<History> = fc.record({
  init: initArb,
  ops: fc.array(opArb, { minLength: 0, maxLength: 8 }),
});

const STATES = [
  'set-cookie-multi',
  'case-fold-combine',
  'invalid-name-or-value',
  'delete-and-readd',
  'empty-init',
] as const;

function isEmptyInit(spec: HeaderInitSpec): boolean {
  if (spec.kind === 'none' || spec.kind === 'empty-array' || spec.kind === 'empty-record') return true;
  if (spec.kind === 'pairs' || spec.kind === 'record' || spec.kind === 'copy') return spec.entries.length === 0;
  return false;
}

function reached(h: History, _trace: ReadonlyArray<Observation>, e: Expected): string[] {
  const out: string[] = [];
  if (isEmptyInit(h.init)) out.push('empty-init');
  if (!e.init.ok || e.steps.some((s) => !s.ok)) out.push('invalid-name-or-value');
  if (e.final && e.final.setCookies.length >= 2) out.push('set-cookie-multi');

  // Detect case-folded combining of a non-Set-Cookie header across init and ops.
  if (e.init.ok && e.final) {
    const rawNamesByLower = new Map<string, Set<string>>();
    const addRaw = (raw: string) => {
      const lower = raw.toLowerCase();
      if (lower === 'set-cookie') return;
      let set = rawNamesByLower.get(lower);
      if (!set) {
        set = new Set();
        rawNamesByLower.set(lower, set);
      }
      set.add(raw);
    };
    if (h.init.kind === 'pairs' || h.init.kind === 'record' || h.init.kind === 'copy') {
      for (const [k] of h.init.entries) addRaw(k);
    }
    const deletedLower = new Set<string>();
    let sawDeleteAndReadd = false;
    for (let i = 0; i < h.ops.length; i++) {
      const step = h.ops[i]!;
      const outcome = e.steps[i];
      if (!outcome || !outcome.ok) continue;
      if (step.op === 'append' || step.op === 'set') {
        const lower = step.name.toLowerCase();
        if (deletedLower.has(lower)) sawDeleteAndReadd = true;
        addRaw(step.name);
      } else if (step.op === 'delete') {
        deletedLower.add(step.name.toLowerCase());
      }
    }
    if (sawDeleteAndReadd) out.push('delete-and-readd');
    for (const [k, v] of e.final.entries) {
      if (k !== 'set-cookie' && v.includes(', ') && (rawNamesByLower.get(k)?.size ?? 0) >= 2) {
        out.push('case-fold-combine');
        break;
      }
    }
  }
  return out;
}

const constructed = [
  {
    name: 'multiple Set-Cookie appends',
    enters: ['set-cookie-multi'],
    build: (g: History): History => ({
      ...g,
      init: {
        kind: 'pairs',
        entries: [
          ['Set-Cookie', 'a=1; Path=/'],
          ['SET-COOKIE', 'b=2; HttpOnly'],
        ],
      },
      ops: [
        { op: 'append', name: 'set-cookie', value: '  c=3; Secure  ' },
        { op: 'get', name: 'Set-Cookie' },
        { op: 'getSetCookie' },
        { op: 'entries' },
        { op: 'forEach' },
      ],
    }),
  },
  {
    name: 'case-folded append combination',
    enters: ['case-fold-combine'],
    build: (g: History): History => ({
      ...g,
      init: { kind: 'record', entries: [['X-Custom', '  v1  ']] },
      ops: [
        { op: 'append', name: 'x-custom', value: '\t\r\n v2 \r\n\t' },
        { op: 'get', name: 'X-CUSTOM' },
        { op: 'entries' },
        { op: 'keys' },
        { op: 'values' },
      ],
    }),
  },
  {
    name: 'invalid header name or value',
    enters: ['invalid-name-or-value'],
    build: (g: History): History => ({
      ...g,
      init: { kind: 'none' },
      ops: [
        { op: 'append', name: 'bad name', value: 'v1' },
        { op: 'set', name: 'x-alpha', value: 'a\nb' },
        { op: 'set', name: 'x-alpha', value: 'a\x00b' },
        { op: 'set', name: 'x-alpha', value: 'bad\u0100val' },
        { op: 'get', name: '' },
        { op: 'has', name: 'a:b' },
      ],
    }),
  },
  {
    name: 'delete and re-add header',
    enters: ['delete-and-readd'],
    build: (g: History): History => ({
      ...g,
      init: { kind: 'pairs', entries: [['X-Alpha', 'v1']] },
      ops: [
        { op: 'has', name: 'x-alpha' },
        { op: 'delete', name: 'x-alpha' },
        { op: 'has', name: 'X-Alpha' },
        { op: 'get', name: 'X-Alpha' },
        { op: 'append', name: 'X-Alpha', value: 'v2' },
        { op: 'get', name: 'x-alpha' },
      ],
    }),
  },
  {
    name: 'empty init with empty value and copy',
    enters: ['empty-init'],
    build: (g: History): History => ({
      ...g,
      init: { kind: 'none' },
      ops: [
        { op: 'getSetCookie' },
        { op: 'entries' },
        { op: 'set', name: "X-Token-!#$%&'*+-.^_`|~09", value: '' },
        { op: 'get', name: "X-Token-!#$%&'*+-.^_`|~09" },
        { op: 'set', name: 'X-AZaz09', value: 'v1' },
        { op: 'get', name: 'x-azaz09' },
      ],
    }),
  },
];

// ---- The driver and check. ----

function createBakeHeaders(): HeadersCtorLike {
  const g: Record<string, unknown> = {};
  const define = (name: string, value: unknown) => {
    g[name] = value;
  };
  const { Headers } = installWebHeaders(g, define, Symbol('bake.headers.oracle'));
  return Headers as unknown as HeadersCtorLike;
}

function driver(h: History, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const BakeHeaders = createBakeHeaders();
    const res = runHeadersHistory(BakeHeaders, h);
    observe('init', res.init);
    observe('steps', res.steps);
    observe('final', res.final);
  } catch (error) {
    observe('driverError', error instanceof Error ? { name: error.name, message: error.message } : String(error));
  }
}

const valueAt = (obs: ReadonlyArray<Observation>, checkpoint: string) =>
  obs.find((o) => o.checkpoint === checkpoint)?.value;

const swap = (trace: ReadonlyArray<Observation>, checkpoint: string, f: (v: any) => unknown) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: f(o.value) } : o));

oracleProperty<History, Expected>({
  id: 'web-headers-mutation-parity',
  owns: ['packages/core/src/web-headers.js'],
  law: {
    statement:
      'For every sequence of Headers initialization and operations over valid and invalid names and values, BakeNative Headers produces the exact same return values, sorted pair order, getSetCookie() list, and TypeError outcomes as Node native WHATWG Headers.',
    authority: 'WHATWG Fetch Standard §2.2.2 Headers (verified differentially against Node native globalThis.Headers).',
    limits:
      'Covers public Headers constructor and methods under guard="none"; request/response/immutable guards belong to web-fetch.js.',
  },
  histories: {
    arbitrary,
    states: [...STATES],
    runs: 100,
    fixedSeeds: [20261210],
    constructed,
  },
  model,
  reached,
  driver,
  check(_h, obs, e) {
    return (
      differs('driverError', 'headers-mutation-parity', valueAt(obs, 'driverError'), undefined, 'driver threw') ??
      differs('init', 'headers-mutation-parity', valueAt(obs, 'init'), e.init) ??
      differs('steps', 'headers-mutation-parity', valueAt(obs, 'steps'), e.steps) ??
      differs('final', 'headers-mutation-parity', valueAt(obs, 'final'), e.final) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'reverses getSetCookie order',
      law: 'headers-mutation-parity',
      history: { constructed: 'multiple Set-Cookie appends' },
      corrupt: (trace) =>
        swap(trace, 'final', (v: FinalSnapshot) => ({
          ...v,
          setCookies: [...v.setCookies].reverse(),
        })),
    },
    {
      name: 'swallows TypeError on invalid header name or value',
      law: 'headers-mutation-parity',
      history: { constructed: 'invalid header name or value' },
      corrupt: (trace) =>
        swap(trace, 'steps', (steps: Outcome<unknown>[]) =>
          steps.map((s, i) => (i === 0 ? { ok: true, value: null } : s)),
        ),
    },
  ],
});
