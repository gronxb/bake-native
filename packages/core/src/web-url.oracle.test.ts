/*
This oracle owns WHATWG URL parsing, serialization, component setters, and `URLSearchParams`
parity in `packages/core/src/web-url.js`. It observes `new URL(input, base)`, `URL.canParse`,
`URL.parse`, every component setter (`protocol`, `username`, `password`, `hostname`, `host`,
`port`, `pathname`, `search`, `hash`, `href`), and `URLSearchParams` (standalone and bound to
`url.searchParams`) on an isolated `installWebUrl` sandbox.

```ts
new URL('https://example.com:443/a/../b?x=1').href // → 'https://example.com/b?x=1'
new URL('https://bücher.example/').hostname // → 'xn--bcher-kva.example'
URL.canParse('http://[::1') // → false
const u = new URL('https://example.com/?a=1&a=2'); u.searchParams.delete('a', '1'); u.search // → '?a=2'
```

Special schemes (`http`, `https`, `ws`, `wss`, `ftp`, `file`) normalize default ports, IPv4/IPv6
and IDNA hosts, backslashes, and dot-segments, whereas non-special opaque-path URLs (`foo:opaque`,
`data:...`, `mailto:...`) reject host/pathname mutations and serialize `origin` as `'null'`. A
`URL`'s `searchParams` view stays live in both directions: mutating `searchParams` rewrites
`url.search`, and assigning `url.search` reparses `searchParams` in place.

Three moving parts govern the contract. The URL parser resolves optional base URLs, normalizes
special vs non-special hosts (IPv4, IPv6, UTS #46 IDNA), and collapses dot-segments with
context-specific percent-encode sets. Component setters run targeted parser states that silently
ignore invalid mutations (except `href`, which throws `TypeError`). `URLSearchParams` maintains an
ordered tuple list with `application/x-www-form-urlencoded` encoding, UTF-16 code-unit `sort()`,
two-argument `delete(name, value)` / `has(name, value)`, and bidirectional synchronization with its
owning `URL`.

Laws:
- `url-parse-and-setters-parity`: For every URL, optional base, and component setter sequence over
  special and non-special schemes, IPv4/IPv6/IDNA hosts, dot-segments, percent-encoding, and
  invalid inputs, BakeNative `URL` produces the exact same `href`, `origin`, `protocol`,
  `username`, `password`, `host`, `hostname`, `port`, `pathname`, `search`, `hash`, `canParse`,
  `parse`, and `TypeError` outcomes as Node's native WHATWG `URL` (WHATWG URL Standard §4 & §6).
- `url-search-params-parity`: For every `URLSearchParams` initialization (`string`, `pairs`,
  `record`, `URLSearchParams`, or live `url.searchParams`) and mutation sequence (`append`, `set`,
  `delete(k)`, `delete(k, v)`, `has(k)`, `has(k, v)`, `get`, `getAll`, `sort`, `size`, `toString`,
  and live `url.search` sync), BakeNative `URLSearchParams` matches Node's native WHATWG
  `URLSearchParams` identically (WHATWG URL Standard §5).

Each model runs the exact same history against Node's native `globalThis.URL` and
`globalThis.URLSearchParams` without importing production code. Each driver runs the history
against a fresh `installWebUrl` sandbox and observes only plain serializable snapshots. Constructed
histories force all six required states (`special-scheme`, `non-special-scheme`, `idna-or-ip`,
`invalid-url`, `live-search-sync`, `two-arg-delete-has`).

Limits: Hostile JS objects with side-effecting `toString` getters and WebIDL prototype metadata
checks are covered in `web-url.test.ts`; generated inputs focus on ASCII, Latin-1, and curated
IDNA/UTF-8 strings rather than arbitrary multi-plane Unicode fuzzing; opaque-path base URLs are
excluded from `base` because Node 24's `ada-url` erroneously accepts non-`#`-prefixed relative
inputs containing `#` against an opaque base (`new URL('a#top', 'foo:opaque')`), contradicting
WHATWG URL §4.3 `no scheme state`.
*/
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { Observation } from '@tanstack/oracles';
import { installWebUrl } from './web-url.js';

type Pair = [string, string];

type UrlSetterProp =
  | 'protocol'
  | 'username'
  | 'password'
  | 'hostname'
  | 'host'
  | 'port'
  | 'pathname'
  | 'search'
  | 'hash'
  | 'href';

interface UrlSetterOp {
  prop: UrlSetterProp;
  value: string;
}

interface UrlHistory {
  input: string;
  base: string | null;
  setters: UrlSetterOp[];
}

interface UrlSnapshot {
  href: string;
  origin: string;
  protocol: string;
  username: string;
  password: string;
  host: string;
  hostname: string;
  port: string;
  pathname: string;
  search: string;
  hash: string;
}

interface UrlExpected {
  canParse: boolean;
  parseHref: string | null;
  initial: { ok: true; snap: UrlSnapshot } | { ok: false; error: string };
  steps: Array<{ ok: true; snap: UrlSnapshot } | { ok: false; error: string; snap: UrlSnapshot }>;
}

type URLCtorLike = {
  new (
    input: string,
    base?: string,
  ): UrlSnapshot & {
    searchParams: URLSearchParamsLike;
    toString(): string;
  };
  canParse(input: string, base?: string): boolean;
  parse(input: string, base?: string): { href: string } | null;
};

interface URLSearchParamsLike {
  readonly size: number;
  append(name: string, value: string): void;
  set(name: string, value: string): void;
  delete(name: string, value?: string): void;
  has(name: string, value?: string): boolean;
  get(name: string): string | null;
  getAll(name: string): string[];
  sort(): void;
  toString(): string;
  entries(): IterableIterator<[string, string]>;
  keys(): IterableIterator<string>;
  values(): IterableIterator<string>;
  forEach(cb: (value: string, key: string, parent: unknown) => void): void;
}

type URLSearchParamsCtorLike = new (init?: unknown) => URLSearchParamsLike;

function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

function snapshotUrl(u: UrlSnapshot): UrlSnapshot {
  return {
    href: u.href,
    origin: u.origin,
    protocol: u.protocol,
    username: u.username,
    password: u.password,
    host: u.host,
    hostname: u.hostname,
    port: u.port,
    pathname: u.pathname,
    search: u.search,
    hash: u.hash,
  };
}

function runUrlHistory(URLCtor: URLCtorLike, h: UrlHistory): UrlExpected {
  const canParse = h.base === null ? URLCtor.canParse(h.input) : URLCtor.canParse(h.input, h.base);
  const parsed = h.base === null ? URLCtor.parse(h.input) : URLCtor.parse(h.input, h.base);
  const parseHref = parsed ? parsed.href : null;

  let u: InstanceType<URLCtorLike>;
  try {
    u = h.base === null ? new URLCtor(h.input) : new URLCtor(h.input, h.base);
  } catch (error) {
    return {
      canParse,
      parseHref,
      initial: { ok: false, error: errorNameOf(error) },
      steps: [],
    };
  }

  const initial = { ok: true as const, snap: snapshotUrl(u) };
  const steps: UrlExpected['steps'] = [];
  for (const s of h.setters) {
    try {
      (u as Record<UrlSetterProp, string>)[s.prop] = s.value;
      steps.push({ ok: true, snap: snapshotUrl(u) });
    } catch (error) {
      steps.push({ ok: false, error: errorNameOf(error), snap: snapshotUrl(u) });
    }
  }
  return { canParse, parseHref, initial, steps };
}

// ---- Law 1: URL parsing and component setters ----

const NativeURL = globalThis.URL as unknown as URLCtorLike;
const NativeURLSearchParams = globalThis.URLSearchParams as unknown as URLSearchParamsCtorLike;

function urlModel(h: UrlHistory): UrlExpected {
  return runUrlHistory(NativeURL, h);
}

const specialUrlArb = fc.constantFrom(
  'https://example.com:443/a/../b/./c?x=1&y=2#frag',
  'http://user:pass@127.0.0.1:80/foo%20bar',
  'http://[::1]:8080/path',
  'http://0x7f.1/test',
  'http://[2001:db8::1]/a/b',
  'https://bücher.example/über?q=café',
  'https://xn--bcher-kva.example/p',
  'ws://example.com:80/socket',
  'wss://example.com:443/s',
  'ftp://user@example.com:21/dir',
  'file:///C:/Users/test/a/../b',
  'file://localhost/etc/hosts',
);

const nonSpecialUrlArb = fc.constantFrom(
  'foo://host:123/a/../b?q=1#h',
  'foo:opaque/path?q=1#h',
  'data:text/plain;base64,SGVsbG8=',
  'mailto:user@example.com?subject=hi',
  'custom+scheme://example.test/p',
);

const relativeUrlArb = fc.constantFrom(
  '../rel/path?k=v#top',
  '//other.test/x/y',
  '/abs/path',
  '?only=query',
  '#only-hash',
  'sub/page.html',
);

const invalidUrlArb = fc.constantFrom(
  'http://[::1',
  'http://example.com:99999/',
  'not a url',
  'http://256.256.256.256/',
  'http://bad host/',
  'http://:80/',
  '',
);

const asciiUrlArb = fc.string({ unit: 'binary-ascii', minLength: 0, maxLength: 32 });

const urlInputArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 5, arbitrary: specialUrlArb },
  { weight: 3, arbitrary: nonSpecialUrlArb },
  { weight: 2, arbitrary: relativeUrlArb },
  { weight: 2, arbitrary: invalidUrlArb },
  { weight: 1, arbitrary: asciiUrlArb },
);

const urlBaseArb: fc.Arbitrary<string | null> = fc.option(
  fc.constantFrom(
    'https://example.com/a/b/c',
    'http://127.0.0.1:8080/dir/file',
    'file:///tmp/dir/file',
    'foo://host/a/b',
    'not-a-base',
  ),
  { nil: null },
);

const setterPropArb: fc.Arbitrary<UrlSetterProp> = fc.constantFrom(
  'protocol',
  'username',
  'password',
  'hostname',
  'host',
  'port',
  'pathname',
  'search',
  'hash',
  'href',
);

const setterValueArb: fc.Arbitrary<string> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.constantFrom(
      'http:',
      'https:',
      'ws:',
      'file:',
      'foo:',
      'user:1',
      'p@ss/#',
      'example.org',
      '127.0.0.1',
      '[::1]',
      'bücher.example',
      'example.org:9090',
      '',
      '80',
      '443',
      '8080',
      '99999',
      '/x/../y/z?q',
      'rel/path',
      '?a=1&b=2',
      'k=v',
      '#sec 1',
      'https://other.example/new',
      'invalid url',
    ),
  },
  { weight: 1, arbitrary: fc.string({ unit: 'binary-ascii', minLength: 0, maxLength: 28 }) },
);

const urlArbitrary: fc.Arbitrary<UrlHistory> = fc.record({
  input: urlInputArb,
  base: urlBaseArb,
  setters: fc.array(fc.record({ prop: setterPropArb, value: setterValueArb }), { minLength: 0, maxLength: 6 }),
});

const URL_STATES = ['special-scheme', 'non-special-scheme', 'idna-or-ip', 'invalid-url'] as const;
const SPECIAL_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:', 'ftp:', 'file:']);

function urlReached(_h: UrlHistory, _trace: ReadonlyArray<Observation>, e: UrlExpected): string[] {
  const out: string[] = [];
  if (!e.initial.ok) {
    out.push('invalid-url');
    return out;
  }
  const proto = e.initial.snap.protocol;
  if (SPECIAL_PROTOCOLS.has(proto)) out.push('special-scheme');
  else out.push('non-special-scheme');

  const host = e.initial.snap.hostname;
  if (host.startsWith('[') || host.startsWith('xn--') || /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    out.push('idna-or-ip');
  }
  return out;
}

const urlConstructed = [
  {
    name: 'special scheme with dot-segments and setters',
    enters: ['special-scheme'],
    build: (g: UrlHistory): UrlHistory => ({
      ...g,
      input: 'https://example.com:443/a/../b/./c?x=1&y=2#frag',
      base: null,
      setters: [
        { prop: 'protocol', value: 'http:' },
        { prop: 'port', value: '8080' },
        { prop: 'username', value: 'user:1' },
        { prop: 'password', value: 'p@ss/#' },
        { prop: 'pathname', value: '/x/../y/z?q' },
        { prop: 'hash', value: '#sec 1' },
      ],
    }),
  },
  {
    name: 'non-special opaque scheme with ignored host setter',
    enters: ['non-special-scheme'],
    build: (g: UrlHistory): UrlHistory => ({
      ...g,
      input: 'foo:opaque/path?q=1#h',
      base: null,
      setters: [
        { prop: 'hostname', value: 'example.org' },
        { prop: 'pathname', value: '/x/../y/z?q' },
        { prop: 'search', value: 'k=v' },
        { prop: 'hash', value: '#sec 1' },
      ],
    }),
  },
  {
    name: 'IDNA domain and IPv4/IPv6 host normalization',
    enters: ['special-scheme', 'idna-or-ip'],
    build: (g: UrlHistory): UrlHistory => ({
      ...g,
      input: 'https://bücher.example/über?q=café',
      base: null,
      setters: [
        { prop: 'hostname', value: '[::1]' },
        { prop: 'port', value: '8080' },
        { prop: 'hostname', value: '127.0.0.1' },
      ],
    }),
  },
  {
    name: 'invalid URL fails parse and constructor with TypeError',
    enters: ['invalid-url'],
    build: (g: UrlHistory): UrlHistory => ({
      ...g,
      input: 'http://[::1',
      base: null,
      setters: [],
    }),
  },
];

function createBakeUrlEnv(): { URL: URLCtorLike; URLSearchParams: URLSearchParamsCtorLike } {
  const g: Record<string, unknown> = {};
  const { URL, URLSearchParams } = installWebUrl(g);
  return {
    URL: URL as unknown as URLCtorLike,
    URLSearchParams: URLSearchParams as unknown as URLSearchParamsCtorLike,
  };
}

function urlDriver(h: UrlHistory, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const { URL } = createBakeUrlEnv();
    const res = runUrlHistory(URL, h);
    observe('canParse', res.canParse);
    observe('parseHref', res.parseHref);
    observe('initial', res.initial);
    observe('steps', res.steps);
  } catch (error) {
    observe('driverError', error instanceof Error ? { name: error.name, message: error.message } : String(error));
  }
}

const valueAt = (obs: ReadonlyArray<Observation>, checkpoint: string) =>
  obs.find((o) => o.checkpoint === checkpoint)?.value;

const swap = (trace: ReadonlyArray<Observation>, checkpoint: string, f: (v: any) => unknown) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: f(o.value) } : o));

oracleProperty<UrlHistory, UrlExpected>({
  id: 'web-url-parse-and-setters-parity',
  owns: ['packages/core/src/web-url.js'],
  law: {
    statement:
      'For every URL, optional base, and component setter sequence over special and non-special schemes, IPv4/IPv6/IDNA hosts, dot-segments, percent-encoding, and invalid inputs, BakeNative URL produces the exact same component getters, canParse, parse, and TypeError outcomes as Node native WHATWG URL.',
    authority: 'WHATWG URL Standard §4 & §6 (verified differentially against Node native globalThis.URL).',
    limits:
      'ASCII, Latin-1, and curated IDNA/UTF-8 inputs; opaque-path base URLs excluded due to Node 24 ada-url # bug; hostile toString getters are tested in web-url.test.ts.',
  },
  histories: {
    arbitrary: urlArbitrary,
    states: [...URL_STATES],
    runs: 100,
    fixedSeeds: [20261210],
    constructed: urlConstructed,
  },
  model: urlModel,
  reached: urlReached,
  driver: urlDriver,
  check(_h, obs, e) {
    return (
      differs('driverError', 'url-parse-and-setters-parity', valueAt(obs, 'driverError'), undefined, 'driver threw') ??
      differs('canParse', 'url-parse-and-setters-parity', valueAt(obs, 'canParse'), e.canParse) ??
      differs('parseHref', 'url-parse-and-setters-parity', valueAt(obs, 'parseHref'), e.parseHref) ??
      differs('initial', 'url-parse-and-setters-parity', valueAt(obs, 'initial'), e.initial) ??
      differs('steps', 'url-parse-and-setters-parity', valueAt(obs, 'steps'), e.steps) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'skips dot-segment collapsing on special URL',
      law: 'url-parse-and-setters-parity',
      history: { constructed: 'special scheme with dot-segments and setters' },
      corrupt: (trace) =>
        swap(trace, 'initial', (v: UrlExpected['initial']) =>
          v.ok ? { ok: true, snap: { ...v.snap, pathname: '/a/../b/./c' } } : v,
        ),
    },
    {
      name: 'reports canParse true on invalid URL',
      law: 'url-parse-and-setters-parity',
      history: { constructed: 'invalid URL fails parse and constructor with TypeError' },
      corrupt: (trace) => swap(trace, 'canParse', () => true),
    },
  ],
});

// ---- Law 2: URLSearchParams & live URL.search synchronization ----

type ParamsInitSpec =
  | { kind: 'none' }
  | { kind: 'string'; query: string }
  | { kind: 'pairs'; entries: Pair[] }
  | { kind: 'record'; entries: Pair[] }
  | { kind: 'copy'; entries: Pair[] }
  | { kind: 'live-url'; url: string }
  | { kind: 'invalid-short-pair' }
  | { kind: 'invalid-long-pair' };

type ParamsOp =
  | { op: 'append'; name: string; value: string }
  | { op: 'set'; name: string; value: string }
  | { op: 'delete1'; name: string }
  | { op: 'delete2'; name: string; value: string }
  | { op: 'has1'; name: string }
  | { op: 'has2'; name: string; value: string }
  | { op: 'get'; name: string }
  | { op: 'getAll'; name: string }
  | { op: 'sort' }
  | { op: 'setUrlSearch'; search: string };

interface ParamsHistory {
  init: ParamsInitSpec;
  ops: ParamsOp[];
}

interface ParamsSnapshot {
  size: number;
  str: string;
  entries: Pair[];
  keys: string[];
  values: string[];
  forEachPairs: Pair[];
  urlSearch: string | null;
  urlHref: string | null;
}

interface ParamsExpected {
  init: { ok: true } | { ok: false; error: string };
  steps: Array<{ ok: true; value: unknown } | { ok: false; error: string }>;
  final: ParamsSnapshot | null;
}

function runParamsHistory(URLCtor: URLCtorLike, USPCtor: URLSearchParamsCtorLike, h: ParamsHistory): ParamsExpected {
  let sp: URLSearchParamsLike;
  let boundUrl: (UrlSnapshot & { searchParams: URLSearchParamsLike }) | null = null;
  try {
    switch (h.init.kind) {
      case 'none':
        sp = new USPCtor();
        break;
      case 'string':
        sp = new USPCtor(h.init.query);
        break;
      case 'pairs':
        sp = new USPCtor(h.init.entries.map(([k, v]) => [k, v]));
        break;
      case 'record': {
        const rec: Record<string, string> = {};
        for (const [k, v] of h.init.entries) rec[k] = v;
        sp = new USPCtor(rec);
        break;
      }
      case 'copy': {
        const src = new USPCtor(h.init.entries.map(([k, v]) => [k, v]));
        sp = new USPCtor(src);
        break;
      }
      case 'live-url':
        boundUrl = new URLCtor(h.init.url);
        sp = boundUrl.searchParams;
        break;
      case 'invalid-short-pair':
        sp = new USPCtor([['only-one']]);
        break;
      case 'invalid-long-pair':
        sp = new USPCtor([['a', '1', 'extra']]);
        break;
    }
  } catch (error) {
    return { init: { ok: false, error: errorNameOf(error) }, steps: [], final: null };
  }

  const steps: ParamsExpected['steps'] = [];
  for (const step of h.ops) {
    try {
      switch (step.op) {
        case 'append':
          sp.append(step.name, step.value);
          steps.push({ ok: true, value: boundUrl ? boundUrl.search : sp.toString() });
          break;
        case 'set':
          sp.set(step.name, step.value);
          steps.push({ ok: true, value: boundUrl ? boundUrl.search : sp.toString() });
          break;
        case 'delete1':
          sp.delete(step.name);
          steps.push({ ok: true, value: boundUrl ? boundUrl.search : sp.toString() });
          break;
        case 'delete2':
          sp.delete(step.name, step.value);
          steps.push({ ok: true, value: boundUrl ? boundUrl.search : sp.toString() });
          break;
        case 'has1':
          steps.push({ ok: true, value: sp.has(step.name) });
          break;
        case 'has2':
          steps.push({ ok: true, value: sp.has(step.name, step.value) });
          break;
        case 'get':
          steps.push({ ok: true, value: sp.get(step.name) });
          break;
        case 'getAll':
          steps.push({ ok: true, value: sp.getAll(step.name) });
          break;
        case 'sort':
          sp.sort();
          steps.push({ ok: true, value: boundUrl ? boundUrl.search : sp.toString() });
          break;
        case 'setUrlSearch':
          if (boundUrl) {
            boundUrl.search = step.search;
            steps.push({ ok: true, value: [boundUrl.search, sp.toString(), sp.size] });
          } else {
            steps.push({ ok: true, value: sp.toString() });
          }
          break;
      }
    } catch (error) {
      steps.push({ ok: false, error: errorNameOf(error) });
    }
  }

  const forEachPairs: Pair[] = [];
  sp.forEach((value, key, parent) => {
    forEachPairs.push([key, parent === sp ? value : '__wrong_parent__']);
  });

  return {
    init: { ok: true },
    steps,
    final: {
      size: sp.size,
      str: sp.toString(),
      entries: [...sp.entries()],
      keys: [...sp.keys()],
      values: [...sp.values()],
      forEachPairs,
      urlSearch: boundUrl ? boundUrl.search : null,
      urlHref: boundUrl ? boundUrl.href : null,
    },
  };
}

function paramsModel(h: ParamsHistory): ParamsExpected {
  return runParamsHistory(NativeURL, NativeURLSearchParams, h);
}

const paramKeyArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom('a', 'b', 'c', 'A', 'k+1', 'space key', 'café', '', 'z', '🚀') },
  { weight: 1, arbitrary: fc.string({ unit: 'binary-ascii', minLength: 0, maxLength: 10 }) },
);

const paramValArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom('1', '2', '3', '', 'a b', 'x+y&z=w', 'café', '%20', 'v~!*()') },
  { weight: 1, arbitrary: fc.string({ unit: 'binary-ascii', minLength: 0, maxLength: 12 }) },
);

const paramPairArb: fc.Arbitrary<Pair> = fc.tuple(paramKeyArb, paramValArb);

const paramsInitArb: fc.Arbitrary<ParamsInitSpec> = fc.oneof(
  { weight: 2, arbitrary: fc.record({ kind: fc.constant<'none'>('none') }) },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant<'string'>('string'),
      query: fc.oneof(
        {
          weight: 4,
          arbitrary: fc.constantFrom(
            '',
            '?a=1&b=2&a=3',
            'a+b=c+d&empty=&flag&&%25=%26',
            '??k=v',
            'caf%C3%A9=1&z=0&A=9',
          ),
        },
        { weight: 1, arbitrary: fc.string({ unit: 'binary-ascii', minLength: 0, maxLength: 24 }) },
      ),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant<'pairs'>('pairs'),
      entries: fc.array(paramPairArb, { minLength: 0, maxLength: 5 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant<'record'>('record'),
      entries: fc.array(paramPairArb, { minLength: 0, maxLength: 4 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'copy'>('copy'),
      entries: fc.array(paramPairArb, { minLength: 0, maxLength: 4 }),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant<'live-url'>('live-url'),
      url: fc.constantFrom('https://example.com/path?a=1&a=2&b=3#top', 'http://example.com/', 'foo:opaque?x=1&y=2'),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'invalid-short-pair'>('invalid-short-pair') }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'invalid-long-pair'>('invalid-long-pair') }) },
);

const paramsOpArb: fc.Arbitrary<ParamsOp> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ op: fc.constant<'append'>('append'), name: paramKeyArb, value: paramValArb }) },
  { weight: 3, arbitrary: fc.record({ op: fc.constant<'set'>('set'), name: paramKeyArb, value: paramValArb }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'delete1'>('delete1'), name: paramKeyArb }) },
  { weight: 3, arbitrary: fc.record({ op: fc.constant<'delete2'>('delete2'), name: paramKeyArb, value: paramValArb }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'has1'>('has1'), name: paramKeyArb }) },
  { weight: 3, arbitrary: fc.record({ op: fc.constant<'has2'>('has2'), name: paramKeyArb, value: paramValArb }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'get'>('get'), name: paramKeyArb }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'getAll'>('getAll'), name: paramKeyArb }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'sort'>('sort') }) },
  {
    weight: 2,
    arbitrary: fc.record({
      op: fc.constant<'setUrlSearch'>('setUrlSearch'),
      search: fc.constantFrom('', '?x=10&y=20', 'a=1&a=2', '?'),
    }),
  },
);

const paramsArbitrary: fc.Arbitrary<ParamsHistory> = fc.record({
  init: paramsInitArb,
  ops: fc.array(paramsOpArb, { minLength: 0, maxLength: 8 }),
});

const PARAMS_STATES = ['live-search-sync', 'two-arg-delete-has'] as const;

function paramsReached(h: ParamsHistory, _trace: ReadonlyArray<Observation>, e: ParamsExpected): string[] {
  const out: string[] = [];
  if (h.init.kind === 'live-url' && e.init.ok && h.ops.length > 0) out.push('live-search-sync');
  if (h.ops.some((o) => o.op === 'delete2') && h.ops.some((o) => o.op === 'has2')) out.push('two-arg-delete-has');
  return out;
}

const paramsConstructed = [
  {
    name: 'live url.searchParams and url.search bidirectional sync',
    enters: ['live-search-sync'],
    build: (g: ParamsHistory): ParamsHistory => ({
      ...g,
      init: { kind: 'live-url', url: 'https://example.com/path?a=1&a=2&b=3#top' },
      ops: [
        { op: 'append', name: 'c', value: 'a b' },
        { op: 'sort' },
        { op: 'setUrlSearch', search: '?x=10&y=20' },
        { op: 'delete1', name: 'x' },
        { op: 'setUrlSearch', search: '' },
      ],
    }),
  },
  {
    name: 'two-argument delete and has preserve sibling values',
    enters: ['two-arg-delete-has'],
    build: (g: ParamsHistory): ParamsHistory => ({
      ...g,
      init: {
        kind: 'pairs',
        entries: [
          ['a', '1'],
          ['a', '2'],
          ['a', '1'],
          ['b', '3'],
        ],
      },
      ops: [
        { op: 'has2', name: 'a', value: '1' },
        { op: 'has2', name: 'a', value: '3' },
        { op: 'delete2', name: 'a', value: '1' },
        { op: 'has2', name: 'a', value: '1' },
        { op: 'has2', name: 'a', value: '2' },
        { op: 'getAll', name: 'a' },
      ],
    }),
  },
];

function paramsDriver(h: ParamsHistory, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const { URL, URLSearchParams } = createBakeUrlEnv();
    const res = runParamsHistory(URL, URLSearchParams, h);
    observe('init', res.init);
    observe('steps', res.steps);
    observe('final', res.final);
  } catch (error) {
    observe('driverError', error instanceof Error ? { name: error.name, message: error.message } : String(error));
  }
}

oracleProperty<ParamsHistory, ParamsExpected>({
  id: 'web-url-search-params-parity',
  owns: ['packages/core/src/web-url.js'],
  law: {
    statement:
      'For every URLSearchParams initialization and mutation sequence including live url.searchParams sync and two-argument delete/has, BakeNative URLSearchParams matches Node native WHATWG URLSearchParams identically.',
    authority:
      'WHATWG URL Standard §5 URLSearchParams (verified differentially against Node native globalThis.URLSearchParams).',
    limits:
      'Standard init forms and public methods; custom iterator protocol edge cases are tested in web-url.test.ts.',
  },
  histories: {
    arbitrary: paramsArbitrary,
    states: [...PARAMS_STATES],
    runs: 100,
    fixedSeeds: [20261210],
    constructed: paramsConstructed,
  },
  model: paramsModel,
  reached: paramsReached,
  driver: paramsDriver,
  check(_h, obs, e) {
    return (
      differs('driverError', 'url-search-params-parity', valueAt(obs, 'driverError'), undefined, 'driver threw') ??
      differs('init', 'url-search-params-parity', valueAt(obs, 'init'), e.init) ??
      differs('steps', 'url-search-params-parity', valueAt(obs, 'steps'), e.steps) ??
      differs('final', 'url-search-params-parity', valueAt(obs, 'final'), e.final) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'fails to clear url.search when searchParams becomes empty',
      law: 'url-search-params-parity',
      history: { constructed: 'live url.searchParams and url.search bidirectional sync' },
      corrupt: (trace) =>
        swap(trace, 'final', (v: ParamsSnapshot) => ({
          ...v,
          urlSearch: '?stale=1',
        })),
    },
    {
      name: 'two-argument delete ignores value filter and deletes all entries for key',
      law: 'url-search-params-parity',
      history: { constructed: 'two-argument delete and has preserve sibling values' },
      corrupt: (trace) =>
        swap(trace, 'final', (v: ParamsSnapshot) => ({
          ...v,
          entries: v.entries.filter(([k]) => k !== 'a'),
        })),
    },
  ],
});
