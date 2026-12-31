/*
This oracle owns WHATWG Fetch `Request` and `Response` construction, buffered `BodyInit` handling,
body consumption (`text`, `json`, `arrayBuffer`, `bytes`, `blob`, `formData`), single-use
`bodyUsed` disturbance, `clone()`, status/method validation, factory methods (`Response.json`,
`Response.redirect`, `Response.error`), and header guards (`request`, `immutable`, `none`) in
`packages/core/src/web-fetch.js`.

```ts
new Request('https://example.com/', { method: 'post', body: 'hi' }).method // → 'POST', content-type 'text/plain;charset=UTF-8'
new Request('https://example.com/', { headers: [['cookie', 'a=1'], ['x-ok', '1']] }).headers.has('cookie') // → false (request guard)
new Response('hi', { status: 204 }) // → throws TypeError (null-body status cannot have body)
Response.redirect('https://example.com/a', 301).headers.set('x-a', '1') // → throws TypeError (immutable guard)
const r = new Response('hi'); await r.text(); await r.text() // → rejects TypeError (bodyUsed === true)
```

`Request` and `Response` combine several easy-to-break invariants: `method` normalizes only the six
WHATWG standard methods (`DELETE`, `GET`, `HEAD`, `OPTIONS`, `POST`, `PUT`) while preserving custom
valid tokens (`PATCH`, `BREW`) and rejecting `CONNECT`/`TRACE`/`TRACK`; a `null` body never flips
`bodyUsed` to `true` even after `text()` resolves to `''`, whereas any non-null body flips
`bodyUsed` synchronously on the first read (even when `json()` or `formData()` later rejects) and
rejects both subsequent reads and `clone()` with `TypeError`; `new Request(existingReq)` consumes
the source request's body when inherited; null-body statuses (`204`, `205`, `304`) reject non-null
bodies with `TypeError` while out-of-range statuses (`< 200` or `> 599`) throw `RangeError`; and
header guards differ across `Request` (`'request'`), `new Response` (`'none'`), and
`Response.redirect`/`Response.error` (`'immutable'`, preserved across `clone()`).

Three moving parts govern the contract. `Request` validates URLs (rejecting embedded credentials),
methods, enum combinations (`only-if-cached` requires `same-origin`; `no-cors` restricts methods),
signals, and `'request'`-guarded headers, and consumes an input `Request`'s body unless overridden.
`Response` and its static factories (`json`, `redirect`, `error`) validate status bounds,
`statusText`, null-body constraints, redirect codes, and header guards. `BodyMixin` extracts
buffered `BodyInit` payloads (`string`, `URLSearchParams`, `Blob`, `ArrayBuffer`/`Uint8Array`,
`FormData`), sets default `Content-Type` only when absent, enforces single-consumption disturbance,
and isolates cloned bodies and headers.

Laws:
- `web-fetch-request-parity`: For every `Request` construction (URL or copy of an existing
  `Request`, method normalization, enums, `AbortSignal`, buffered `BodyInit`, forbidden request
  headers), `clone()`, header mutation, and body consumption sequence, BakeNative `Request` matches
  WHATWG Fetch §5.4 and Node's native `Request` identically.
- `web-fetch-response-parity`: For every `Response` construction (`new Response`, `Response.json`,
  `Response.redirect`, `Response.error`), header mutation, `clone()`, and body consumption sequence
  (`text`, `json`, `arrayBuffer`, `bytes`, `blob`, `formData`, and double-consumption `TypeError`),
  BakeNative `Response` matches WHATWG Fetch §5.5 and Node's native `Response` identically.

Each model runs synchronously against Node's native `globalThis.Request` / `globalThis.Response` /
`Headers` / `URLSearchParams` / `TextEncoder` / `TextDecoder` without importing production code,
computing expected buffered body outputs synchronously while applying WHATWG Fetch §2.2.2's
`'request'` forbidden-header filter on `Request` (which Node 24's server-side undici relaxes). Each
driver runs asynchronously against a fresh `installWebFetch` sandbox and normalizes random multipart
boundary strings for determinism. Constructed histories force every required state.

Limits: Node 24's undici uses guard `'none'` on `Request.headers` (server runtime), so the `Request`
model applies WHATWG Fetch §2.2.2 forbidden request header filtering; `ReadableStream` bodies and
`fetch()` wire transport are fail-closed / tested in `web-fetch.test.ts` and
`web-request-response.test.ts`; random multipart boundaries are normalized in observations for
determinism while full `FormData` round-trip entries are checked via `.formData()`.
*/
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { Observation } from '@tanstack/oracles';
import { installWebFetch } from './web-fetch.js';

const NATIVE_ENCODER = new globalThis.TextEncoder();
const NATIVE_DECODER = new globalThis.TextDecoder();

const FORBIDDEN_REQUEST_HEADERS = new Set([
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'referer',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
]);

function isForbiddenRequestHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return FORBIDDEN_REQUEST_HEADERS.has(lower) || lower.startsWith('proxy-') || lower.startsWith('sec-');
}

function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

function normalizeHeaderValueForSnap(name: string, value: string): string {
  if (name === 'content-type' && value.toLowerCase().startsWith('multipart/form-data; boundary=')) {
    return 'multipart/form-data; boundary=<boundary>';
  }
  return value;
}

const HTTP_TOKEN_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const HTTP_QUOTED_STR_RE = /^[\t\x20-\x7e\x80-\xff]*$/;

// WHATWG Fetch §2.2.2 "get, decode, and split" on a combined header value string.
function splitCombinedHeaderValues(raw: string): string[] {
  const out: string[] = [];
  let start = 0;
  let inQuotes = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '\\' && i + 1 < raw.length) i++;
      else if (ch === '"') inQuotes = false;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(raw.slice(start, i).trim());
      start = i + 1;
    }
  }
  out.push(raw.slice(start).trim());
  return out;
}

// WHATWG MIME Sniffing §4.4 "parse a MIME type" for a single header value item.
function parseSingleMimeType(raw: string): { essence: string; params: Map<string, string> } | null {
  const trimmed = raw.trim();
  const slash = trimmed.indexOf('/');
  if (slash <= 0) return null;
  const semi = trimmed.indexOf(';', slash + 1);
  const type = trimmed.slice(0, slash).toLowerCase();
  const subtype = (semi < 0 ? trimmed.slice(slash + 1) : trimmed.slice(slash + 1, semi)).trim().toLowerCase();
  if (!HTTP_TOKEN_RE.test(type) || !HTTP_TOKEN_RE.test(subtype)) return null;
  const essence = `${type}/${subtype}`;
  const params = new Map<string, string>();
  if (semi >= 0) {
    let i = semi + 1;
    while (i < trimmed.length) {
      while (
        i < trimmed.length &&
        (trimmed[i] === ' ' || trimmed[i] === '\t' || trimmed[i] === '\r' || trimmed[i] === '\n')
      ) {
        i++;
      }
      let nameEnd = i;
      while (nameEnd < trimmed.length && trimmed[nameEnd] !== ';' && trimmed[nameEnd] !== '=') nameEnd++;
      const pName = trimmed.slice(i, nameEnd).toLowerCase();
      i = nameEnd;
      if (i < trimmed.length && trimmed[i] === ';') {
        i++;
        continue;
      }
      if (i >= trimmed.length) break;
      i++; // skip '='
      let pVal = '';
      if (i < trimmed.length && trimmed[i] === '"') {
        i++;
        while (i < trimmed.length) {
          const c = trimmed[i++];
          if (c === '"') break;
          if (c === '\\' && i < trimmed.length) pVal += trimmed[i++];
          else pVal += c;
        }
        const nextSemi = trimmed.indexOf(';', i);
        i = nextSemi < 0 ? trimmed.length : nextSemi + 1;
      } else {
        const nextSemi = trimmed.indexOf(';', i);
        const end = nextSemi < 0 ? trimmed.length : nextSemi;
        pVal = trimmed.slice(i, end).replace(/[ \t\r\n]+$/, '');
        i = nextSemi < 0 ? trimmed.length : nextSemi + 1;
        if (!pVal) continue;
      }
      if (pName && HTTP_TOKEN_RE.test(pName) && HTTP_QUOTED_STR_RE.test(pVal) && !params.has(pName)) {
        params.set(pName, pVal);
      }
    }
  }
  return { essence, params };
}

// WHATWG Fetch §2.2.4 "extract a MIME type" + WHATWG MIME Sniffing §4.5 serialization + File API §3.1 Blob type normalization.
function normalizeMimeForBlob(rawCt: string | null): string {
  if (!rawCt) return '';
  const values = splitCombinedHeaderValues(rawCt);
  let charset: string | null = null;
  let essence: string | null = null;
  let mime: { essence: string; params: Map<string, string> } | null = null;
  for (const value of values) {
    const candidate = parseSingleMimeType(value);
    if (!candidate || candidate.essence === '*/*') continue;
    mime = candidate;
    if (mime.essence !== essence) {
      charset = mime.params.get('charset') ?? null;
      essence = mime.essence;
    } else if (!mime.params.has('charset') && charset !== null) {
      mime.params.set('charset', charset);
    }
  }
  if (!mime) return '';
  if (mime.essence === 'multipart/form-data') return 'multipart/form-data;boundary=<boundary>';
  let out = mime.essence;
  for (const [k, v] of mime.params) {
    const serialized = v.length > 0 && HTTP_TOKEN_RE.test(v) ? v : `"${v.replace(/["\\]/g, '\\$&')}"`;
    out += `;${k}=${serialized}`;
  }
  // Blob constructor lowercases the entire serialized MIME type per WHATWG File API §3.1.
  return new globalThis.Blob([], { type: out }).type;
}

function normalizeBlobTypeForSnap(rawType: string): string {
  if (rawType.startsWith('multipart/form-data;boundary=')) {
    return 'multipart/form-data;boundary=<boundary>';
  }
  return rawType;
}

function createBakeFetchEnv() {
  const g: Record<string, unknown> = { console, setTimeout, clearTimeout };
  installWebFetch(g, null);
  return g as {
    Request: typeof globalThis.Request;
    Response: typeof globalThis.Response;
    Headers: typeof globalThis.Headers;
    Blob: typeof globalThis.Blob;
    File: typeof globalThis.File;
    FormData: typeof globalThis.FormData;
    URLSearchParams: typeof globalThis.URLSearchParams;
    AbortController: typeof globalThis.AbortController;
    AbortSignal: typeof globalThis.AbortSignal;
  };
}

const valueAt = (obs: ReadonlyArray<Observation>, checkpoint: string) =>
  obs.find((o) => o.checkpoint === checkpoint)?.value;

const swap = (trace: ReadonlyArray<Observation>, checkpoint: string, f: (v: any) => unknown) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: f(o.value) } : o));

// ---- Shared BodyInit model & reader helpers ----

type BodySpec =
  | { kind: 'null' }
  | { kind: 'str'; v: string }
  | { kind: 'usp'; pairs: [string, string][] }
  | { kind: 'blob'; text: string; type: string }
  | { kind: 'u8'; bytes: number[] }
  | { kind: 'ab'; bytes: number[] }
  | {
      kind: 'formData';
      entries: Array<
        | { entryKind: 'str'; name: string; value: string }
        | { entryKind: 'file'; name: string; filename: string; text: string; type: string }
      >;
    };

type BodyReaderKind = 'text' | 'json' | 'arrayBuffer' | 'bytes' | 'blob' | 'formData';

type BodyReadResult =
  | { ok: true; kind: 'text'; value: string }
  | { ok: true; kind: 'json'; value: unknown }
  | { ok: true; kind: 'bytes'; value: number[] }
  | { ok: true; kind: 'blob'; size: number; type: string; bytes: number[] }
  | {
      ok: true;
      kind: 'formData';
      entries: Array<
        { k: string; kind: 'str'; v: string } | { k: string; kind: 'file'; name: string; type: string; bytes: number[] }
      >;
    }
  | { ok: false; error: string };

function materializeBodyInit(
  env: {
    Blob: typeof globalThis.Blob;
    File: typeof globalThis.File;
    FormData: typeof globalThis.FormData;
    URLSearchParams: typeof globalThis.URLSearchParams;
  },
  spec: BodySpec,
): BodyInit | null {
  switch (spec.kind) {
    case 'null':
      return null;
    case 'str':
      return spec.v;
    case 'usp':
      return new env.URLSearchParams(spec.pairs);
    case 'blob':
      return new env.Blob([spec.text], { type: spec.type });
    case 'u8':
      return new Uint8Array(spec.bytes);
    case 'ab':
      return new Uint8Array(spec.bytes).buffer;
    case 'formData': {
      const fd = new env.FormData();
      for (const e of spec.entries) {
        if (e.entryKind === 'str') {
          fd.append(e.name, e.value);
        } else {
          fd.append(e.name, new env.File([e.text], e.filename, { type: e.type }));
        }
      }
      return fd;
    }
  }
}

function modelBodyBytes(spec: BodySpec): Uint8Array {
  switch (spec.kind) {
    case 'null':
      return new Uint8Array(0);
    case 'str':
      return NATIVE_ENCODER.encode(spec.v);
    case 'usp':
      return NATIVE_ENCODER.encode(new globalThis.URLSearchParams(spec.pairs).toString());
    case 'blob':
      return NATIVE_ENCODER.encode(spec.text);
    case 'u8':
    case 'ab':
      return new Uint8Array(spec.bytes);
    case 'formData':
      // FormData raw bytes contain a random boundary; only parsed formData() entries are compared.
      return new Uint8Array(0);
  }
}

function computeModelBodyRead(spec: BodySpec, contentType: string | null, reader: BodyReaderKind): BodyReadResult {
  if (spec.kind === 'formData') {
    if (reader === 'formData') {
      const normalizedCt = normalizeMimeForBlob(contentType);
      if (!normalizedCt.startsWith('multipart/form-data')) {
        return { ok: false, error: 'TypeError' };
      }
      return {
        ok: true,
        kind: 'formData',
        entries: spec.entries.map((e) =>
          e.entryKind === 'str'
            ? {
                k: e.name.replace(/\r\n|\r|\n/g, '\r\n'),
                kind: 'str',
                v: e.value.replace(/\r\n|\r|\n/g, '\r\n'),
              }
            : {
                k: e.name.replace(/\r\n|\r|\n/g, '\r\n'),
                kind: 'file',
                name: e.filename,
                type: e.type || 'application/octet-stream',
                bytes: Array.from(NATIVE_ENCODER.encode(e.text)),
              },
        ),
      };
    }
    if (reader === 'blob') {
      return { ok: true, kind: 'blob', size: -1, type: normalizeMimeForBlob(contentType), bytes: [] };
    }
    return { ok: false, error: 'TypeError' };
  }

  const bytes = modelBodyBytes(spec);
  switch (reader) {
    case 'text':
      return { ok: true, kind: 'text', value: NATIVE_DECODER.decode(bytes) };
    case 'json':
      try {
        return { ok: true, kind: 'json', value: JSON.parse(NATIVE_DECODER.decode(bytes)) };
      } catch (e) {
        return { ok: false, error: errorNameOf(e) };
      }
    case 'arrayBuffer':
    case 'bytes':
      return { ok: true, kind: 'bytes', value: Array.from(bytes) };
    case 'blob':
      return {
        ok: true,
        kind: 'blob',
        size: bytes.length,
        type: normalizeMimeForBlob(contentType),
        bytes: Array.from(bytes),
      };
    case 'formData': {
      const mime = normalizeMimeForBlob(contentType);
      if (mime.startsWith('application/x-www-form-urlencoded')) {
        const sp = new globalThis.URLSearchParams(NATIVE_DECODER.decode(bytes));
        return {
          ok: true,
          kind: 'formData',
          entries: [...sp.entries()].map(([k, v]) => ({ k, kind: 'str' as const, v })),
        };
      }
      return { ok: false, error: 'TypeError' };
    }
  }
}

async function runBakeBodyRead(
  target: globalThis.Request | globalThis.Response,
  FileCtor: typeof globalThis.File,
  reader: BodyReaderKind,
  isFormDataBody: boolean,
): Promise<BodyReadResult> {
  try {
    switch (reader) {
      case 'text':
        return { ok: true, kind: 'text', value: await target.text() };
      case 'json':
        return { ok: true, kind: 'json', value: await target.json() };
      case 'arrayBuffer':
        return { ok: true, kind: 'bytes', value: Array.from(new Uint8Array(await target.arrayBuffer())) };
      case 'bytes':
        return { ok: true, kind: 'bytes', value: Array.from(await target.bytes()) };
      case 'blob': {
        const b = await target.blob();
        const bytes = isFormDataBody ? [] : Array.from(await b.bytes());
        return {
          ok: true,
          kind: 'blob',
          size: isFormDataBody ? -1 : b.size,
          type: normalizeBlobTypeForSnap(b.type),
          bytes,
        };
      }
      case 'formData': {
        const fd = await target.formData();
        const entries: Extract<BodyReadResult, { ok: true; kind: 'formData' }>['entries'] = [];
        for (const [k, v] of fd.entries()) {
          if (typeof v === 'string') {
            entries.push({ k, kind: 'str', v });
          } else {
            const name = v instanceof FileCtor ? v.name : '';
            entries.push({ k, kind: 'file', name, type: v.type, bytes: Array.from(await v.bytes()) });
          }
        }
        return { ok: true, kind: 'formData', entries };
      }
    }
  } catch (e) {
    return { ok: false, error: errorNameOf(e) };
  }
}

// ============================================================================
// Law 1: Request parity
// ============================================================================

type ReqHeaderMut = {
  op: 'set' | 'append' | 'delete';
  name: string;
  value: string;
};

interface RequestHistory {
  url: string;
  method: string | null; // null -> omitted
  headers: [string, string][];
  body: BodySpec;
  mode: string | null;
  credentials: string | null;
  cache: string | null;
  redirect: string | null;
  referrerPolicy: string | null;
  windowInvalid: boolean;
  signalKind: 'omitted' | 'fresh' | 'aborted' | 'null' | 'invalid';
  headerMutations: ReqHeaderMut[];
  cloneBeforeRead: boolean;
  copyToNewRequest: 'none' | 'inherit' | 'override-body' | 'detach-signal';
  firstReader: BodyReaderKind;
  secondReader: BodyReaderKind;
  cloneAfterRead: boolean;
}

interface RequestSnap {
  url: string;
  method: string;
  headers: [string, string][];
  mode: string;
  credentials: string;
  cache: string;
  redirect: string;
  referrerPolicy: string;
  bodyUsed: boolean;
  signalAborted: boolean;
}

interface RequestExpected {
  init: { ok: true; snap: RequestSnap } | { ok: false; error: string };
  headerMutErrors: (string | null)[];
  headersAfterMut: [string, string][] | null;
  cloneBefore: { ok: true; bodyUsed: boolean; headersIsolated: boolean; read: BodyReadResult } | null;
  copyResult:
    | {
        ok: true;
        origBodyUsedAfterCopy: boolean;
        copySignalAborted: boolean;
        copyRead: BodyReadResult;
      }
    | { ok: false; error: string }
    | null;
  firstRead: BodyReadResult | null;
  bodyUsedAfterFirst: boolean | null;
  secondRead: BodyReadResult | null;
  cloneAfterReadResult: { ok: boolean; error: string | null } | null;
}

function snapshotHeaders(h: globalThis.Headers, applyRequestGuard: boolean): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of h.entries()) {
    if (applyRequestGuard && isForbiddenRequestHeader(k)) continue;
    out.push([k, normalizeHeaderValueForSnap(k, v)]);
  }
  return out;
}

function buildRequestInit(
  env: {
    Blob: typeof globalThis.Blob;
    File: typeof globalThis.File;
    FormData: typeof globalThis.FormData;
    URLSearchParams: typeof globalThis.URLSearchParams;
    AbortController: typeof globalThis.AbortController;
    AbortSignal: typeof globalThis.AbortSignal;
  },
  h: RequestHistory,
): { init: RequestInit | undefined; controller: globalThis.AbortController | null } {
  const init: Record<string, unknown> = {};
  let hasAny = false;
  let controller: globalThis.AbortController | null = null;

  if (h.method !== null) {
    init.method = h.method;
    hasAny = true;
  }
  if (h.headers.length > 0) {
    init.headers = h.headers.map(([k, v]) => [k, v]);
    hasAny = true;
  }
  if (h.body.kind !== 'null') {
    init.body = materializeBodyInit(env, h.body);
    hasAny = true;
  }
  if (h.mode !== null) {
    init.mode = h.mode;
    hasAny = true;
  }
  if (h.credentials !== null) {
    init.credentials = h.credentials;
    hasAny = true;
  }
  if (h.cache !== null) {
    init.cache = h.cache;
    hasAny = true;
  }
  if (h.redirect !== null) {
    init.redirect = h.redirect;
    hasAny = true;
  }
  if (h.referrerPolicy !== null) {
    init.referrerPolicy = h.referrerPolicy;
    hasAny = true;
  }
  if (h.windowInvalid) {
    init.window = {};
    hasAny = true;
  }
  if (h.signalKind === 'fresh') {
    controller = new env.AbortController();
    init.signal = controller.signal;
    hasAny = true;
  } else if (h.signalKind === 'aborted') {
    init.signal = env.AbortSignal.abort('pre');
    hasAny = true;
  } else if (h.signalKind === 'null') {
    init.signal = null;
    hasAny = true;
  } else if (h.signalKind === 'invalid') {
    init.signal = { fake: true };
    hasAny = true;
  }

  return { init: hasAny ? (init as RequestInit) : undefined, controller };
}

function requestModel(h: RequestHistory): RequestExpected {
  let req: globalThis.Request;
  let controller: globalThis.AbortController | null = null;
  try {
    const built = buildRequestInit(globalThis, h);
    controller = built.controller;
    req = built.init ? new globalThis.Request(h.url, built.init) : new globalThis.Request(h.url);
  } catch (error) {
    return {
      init: { ok: false, error: errorNameOf(error) },
      headerMutErrors: [],
      headersAfterMut: null,
      cloneBefore: null,
      copyResult: null,
      firstRead: null,
      bodyUsedAfterFirst: null,
      secondRead: null,
      cloneAfterReadResult: null,
    };
  }

  const initSnap: RequestSnap = {
    url: req.url,
    method: req.method,
    headers: snapshotHeaders(req.headers, true),
    mode: req.mode,
    credentials: req.credentials,
    cache: req.cache,
    redirect: req.redirect,
    referrerPolicy: req.referrerPolicy,
    bodyUsed: req.bodyUsed,
    signalAborted: req.signal.aborted,
  };

  // Apply header mutations (respecting WHATWG Fetch §2.2.2 'request' guard).
  const headerMutErrors: (string | null)[] = [];
  for (const m of h.headerMutations) {
    try {
      if (isForbiddenRequestHeader(m.name)) {
        // Still validate header name/value syntax via native Headers before silently ignoring.
        const probe = new globalThis.Headers();
        if (m.op === 'delete') probe.delete(m.name);
        else probe[m.op](m.name, m.value);
        headerMutErrors.push(null);
      } else {
        if (m.op === 'delete') req.headers.delete(m.name);
        else req.headers[m.op](m.name, m.value);
        headerMutErrors.push(null);
      }
    } catch (e) {
      headerMutErrors.push(errorNameOf(e));
    }
  }
  const headersAfterMut = snapshotHeaders(req.headers, true);
  const effectiveCt = req.headers.get('content-type');
  const effectiveReader: BodyReaderKind =
    h.body.kind === 'formData' && h.firstReader !== 'formData' && h.firstReader !== 'blob' ? 'formData' : h.firstReader;

  let cloneBefore: RequestExpected['cloneBefore'] = null;
  if (h.cloneBeforeRead) {
    const cl = req.clone();
    cl.headers.set('x-clone-only', 'yes');
    const headersIsolated = !req.headers.has('x-clone-only') && cl.headers.get('x-clone-only') === 'yes';
    cloneBefore = {
      ok: true,
      bodyUsed: cl.bodyUsed,
      headersIsolated,
      read: computeModelBodyRead(h.body, effectiveCt, effectiveReader),
    };
  }

  // Track logical consumption state in the synchronous model.
  let bodyUsed = false;
  const hasBody = h.body.kind !== 'null';

  let copyResult: RequestExpected['copyResult'] = null;
  if (h.copyToNewRequest !== 'none') {
    try {
      if (h.copyToNewRequest === 'inherit') {
        const copied = new globalThis.Request(req);
        if (hasBody) bodyUsed = true;
        copyResult = {
          ok: true,
          origBodyUsedAfterCopy: bodyUsed,
          copySignalAborted: copied.signal.aborted,
          copyRead: computeModelBodyRead(h.body, copied.headers.get('content-type'), effectiveReader),
        };
      } else if (h.copyToNewRequest === 'override-body') {
        const overrideBody: BodySpec = { kind: 'str', v: 'overridden' };
        const copied = new globalThis.Request(req, { method: 'POST', body: 'overridden' });
        copyResult = {
          ok: true,
          origBodyUsedAfterCopy: bodyUsed,
          copySignalAborted: copied.signal.aborted,
          copyRead: computeModelBodyRead(overrideBody, copied.headers.get('content-type'), 'text'),
        };
      } else {
        // detach-signal: signal: null detaches from original controller
        const copied = new globalThis.Request(req, { signal: null });
        if (hasBody) bodyUsed = true;
        if (controller) controller.abort('after-copy');
        copyResult = {
          ok: true,
          origBodyUsedAfterCopy: bodyUsed,
          copySignalAborted: copied.signal.aborted,
          copyRead: computeModelBodyRead(h.body, copied.headers.get('content-type'), effectiveReader),
        };
      }
    } catch (e) {
      copyResult = { ok: false, error: errorNameOf(e) };
    }
  }

  let firstRead: BodyReadResult;
  if (bodyUsed) {
    firstRead = { ok: false, error: 'TypeError' };
  } else {
    if (hasBody) bodyUsed = true;
    firstRead = computeModelBodyRead(h.body, effectiveCt, effectiveReader);
  }
  const bodyUsedAfterFirst = bodyUsed;

  let secondRead: BodyReadResult;
  const secondReaderEff: BodyReaderKind =
    h.body.kind === 'formData' && h.secondReader !== 'formData' && h.secondReader !== 'blob'
      ? 'formData'
      : h.secondReader;
  if (bodyUsed) {
    secondRead = { ok: false, error: 'TypeError' };
  } else {
    if (hasBody) bodyUsed = true;
    secondRead = computeModelBodyRead(h.body, effectiveCt, secondReaderEff);
  }

  let cloneAfterReadResult: RequestExpected['cloneAfterReadResult'] = null;
  if (h.cloneAfterRead) {
    cloneAfterReadResult = bodyUsed ? { ok: false, error: 'TypeError' } : { ok: true, error: null };
  }

  return {
    init: { ok: true, snap: initSnap },
    headerMutErrors,
    headersAfterMut,
    cloneBefore,
    copyResult,
    firstRead,
    bodyUsedAfterFirst,
    secondRead,
    cloneAfterReadResult,
  };
}

async function requestDriver(h: RequestHistory, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const env = createBakeFetchEnv();
    let req: globalThis.Request;
    let controller: globalThis.AbortController | null = null;
    try {
      const built = buildRequestInit(env, h);
      controller = built.controller;
      req = built.init ? new env.Request(h.url, built.init) : new env.Request(h.url);
    } catch (error) {
      observe('init', { ok: false, error: errorNameOf(error) });
      observe('headerMutErrors', []);
      observe('headersAfterMut', null);
      observe('cloneBefore', null);
      observe('copyResult', null);
      observe('firstRead', null);
      observe('bodyUsedAfterFirst', null);
      observe('secondRead', null);
      observe('cloneAfterReadResult', null);
      return;
    }

    observe('init', {
      ok: true,
      snap: {
        url: req.url,
        method: req.method,
        headers: snapshotHeaders(req.headers, false),
        mode: req.mode,
        credentials: req.credentials,
        cache: req.cache,
        redirect: req.redirect,
        referrerPolicy: req.referrerPolicy,
        bodyUsed: req.bodyUsed,
        signalAborted: req.signal.aborted,
      },
    });

    const headerMutErrors: (string | null)[] = [];
    for (const m of h.headerMutations) {
      try {
        if (m.op === 'delete') req.headers.delete(m.name);
        else req.headers[m.op](m.name, m.value);
        headerMutErrors.push(null);
      } catch (e) {
        headerMutErrors.push(errorNameOf(e));
      }
    }
    observe('headerMutErrors', headerMutErrors);
    observe('headersAfterMut', snapshotHeaders(req.headers, false));

    const isFormBody = h.body.kind === 'formData';
    const effectiveReader: BodyReaderKind =
      isFormBody && h.firstReader !== 'formData' && h.firstReader !== 'blob' ? 'formData' : h.firstReader;

    let cloneBefore: RequestExpected['cloneBefore'] = null;
    if (h.cloneBeforeRead) {
      const cl = req.clone();
      cl.headers.set('x-clone-only', 'yes');
      const headersIsolated = !req.headers.has('x-clone-only') && cl.headers.get('x-clone-only') === 'yes';
      cloneBefore = {
        ok: true,
        bodyUsed: cl.bodyUsed,
        headersIsolated,
        read: await runBakeBodyRead(cl, env.File, effectiveReader, isFormBody),
      };
    }
    observe('cloneBefore', cloneBefore);

    let copyResult: RequestExpected['copyResult'] = null;
    if (h.copyToNewRequest !== 'none') {
      try {
        if (h.copyToNewRequest === 'inherit') {
          const copied = new env.Request(req);
          copyResult = {
            ok: true,
            origBodyUsedAfterCopy: req.bodyUsed,
            copySignalAborted: copied.signal.aborted,
            copyRead: await runBakeBodyRead(copied, env.File, effectiveReader, isFormBody),
          };
        } else if (h.copyToNewRequest === 'override-body') {
          const copied = new env.Request(req, { method: 'POST', body: 'overridden' });
          copyResult = {
            ok: true,
            origBodyUsedAfterCopy: req.bodyUsed,
            copySignalAborted: copied.signal.aborted,
            copyRead: await runBakeBodyRead(copied, env.File, 'text', false),
          };
        } else {
          const copied = new env.Request(req, { signal: null });
          if (controller) controller.abort('after-copy');
          copyResult = {
            ok: true,
            origBodyUsedAfterCopy: req.bodyUsed,
            copySignalAborted: copied.signal.aborted,
            copyRead: await runBakeBodyRead(copied, env.File, effectiveReader, isFormBody),
          };
        }
      } catch (e) {
        copyResult = { ok: false, error: errorNameOf(e) };
      }
    }
    observe('copyResult', copyResult);

    const firstRead = await runBakeBodyRead(req, env.File, effectiveReader, isFormBody);
    observe('firstRead', firstRead);
    observe('bodyUsedAfterFirst', req.bodyUsed);

    const secondReaderEff: BodyReaderKind =
      isFormBody && h.secondReader !== 'formData' && h.secondReader !== 'blob' ? 'formData' : h.secondReader;
    const secondRead = await runBakeBodyRead(req, env.File, secondReaderEff, isFormBody);
    observe('secondRead', secondRead);

    let cloneAfterReadResult: RequestExpected['cloneAfterReadResult'] = null;
    if (h.cloneAfterRead) {
      try {
        req.clone();
        cloneAfterReadResult = { ok: true, error: null };
      } catch (e) {
        cloneAfterReadResult = { ok: false, error: errorNameOf(e) };
      }
    }
    observe('cloneAfterReadResult', cloneAfterReadResult);
  } catch (error) {
    observe('driverError', error instanceof Error ? { name: error.name, message: error.message } : String(error));
  }
}

const bodySpecArb: fc.Arbitrary<BodySpec> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ kind: fc.constant<'null'>('null') }) },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant<'str'>('str'),
      v: fc.constantFrom('', 'hello', '{"ok":true,"n":42}', '\uFEFFbom-text', 'not-json', 'a=1&b=two+words'),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'usp'>('usp'),
      pairs: fc.array(fc.tuple(fc.constantFrom('a', 'b', 'q'), fc.constantFrom('1', 'hello world', 'café')), {
        minLength: 0,
        maxLength: 3,
      }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'blob'>('blob'),
      text: fc.constantFrom('blob-hi', '{"blob":1}', ''),
      type: fc.constantFrom('', 'text/csv', 'application/json'),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'u8'>('u8'),
      bytes: fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 0, maxLength: 10 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'ab'>('ab'),
      bytes: fc.array(fc.integer({ min: 32, max: 126 }), { minLength: 0, maxLength: 8 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'formData'>('formData'),
      entries: fc.array(
        fc.oneof(
          fc.record({
            entryKind: fc.constant<'str'>('str'),
            name: fc.constantFrom('field', 'note'),
            value: fc.constantFrom('val1', 'line1\nline2'),
          }),
          fc.record({
            entryKind: fc.constant<'file'>('file'),
            name: fc.constantFrom('upload'),
            filename: fc.constantFrom('a.txt', 'doc.json'),
            text: fc.constantFrom('file-body', '{"x":1}'),
            type: fc.constantFrom('text/plain', 'application/json', ''),
          }),
        ),
        { minLength: 1, maxLength: 3 },
      ),
    }),
  },
);

const readerArb = fc.constantFrom<BodyReaderKind>('text', 'json', 'arrayBuffer', 'bytes', 'blob', 'formData');

const reqHeaderNameArb = fc.constantFrom(
  'X-Custom',
  'Accept',
  'Content-Type',
  'Cookie',
  'Host',
  'Origin',
  'Sec-Fetch-Site',
  'Proxy-Authorization',
);

const reqHeaderValArb = fc.constantFrom('v1', 'text/plain', 'application/json', 'a=1');

const reqArbitrary: fc.Arbitrary<RequestHistory> = fc.record({
  url: fc.oneof(
    { weight: 8, arbitrary: fc.constantFrom('https://example.com/api', 'http://example.com:8080/items?a=1') },
    { weight: 1, arbitrary: fc.constantFrom('https://user:pass@example.com/', 'not-a-url') },
  ),
  method: fc.option(
    fc.oneof(
      {
        weight: 8,
        arbitrary: fc.constantFrom('post', 'put', 'POST', 'PUT', 'delete', 'options', 'BREW', 'get', 'head'),
      },
      { weight: 1, arbitrary: fc.constantFrom('CONNECT', 'trace', 'BAD METHOD') },
    ),
    { nil: null },
  ),
  headers: fc.array(fc.tuple(reqHeaderNameArb, reqHeaderValArb), { minLength: 0, maxLength: 4 }),
  body: bodySpecArb,
  mode: fc.option(
    fc.oneof(
      { weight: 8, arbitrary: fc.constantFrom('cors', 'same-origin', 'no-cors') },
      { weight: 1, arbitrary: fc.constant('invalid-mode') },
    ),
    { nil: null },
  ),
  credentials: fc.option(
    fc.oneof(
      { weight: 8, arbitrary: fc.constantFrom('same-origin', 'omit', 'include') },
      { weight: 1, arbitrary: fc.constant('bad-cred') },
    ),
    { nil: null },
  ),
  cache: fc.option(fc.constantFrom('default', 'no-store', 'only-if-cached'), { nil: null }),
  redirect: fc.option(fc.constantFrom('follow', 'error', 'manual'), { nil: null }),
  referrerPolicy: fc.option(
    fc.oneof(
      { weight: 8, arbitrary: fc.constantFrom('', 'no-referrer', 'origin') },
      { weight: 1, arbitrary: fc.constant('bad-policy') },
    ),
    { nil: null },
  ),
  windowInvalid: fc.oneof({ weight: 12, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }),
  signalKind: fc.oneof(
    {
      weight: 8,
      arbitrary: fc.constantFrom<'omitted' | 'fresh' | 'aborted' | 'null'>('omitted', 'fresh', 'aborted', 'null'),
    },
    { weight: 1, arbitrary: fc.constant<'invalid'>('invalid') },
  ),
  headerMutations: fc.array(
    fc.record({
      op: fc.constantFrom<'set' | 'append' | 'delete'>('set', 'append', 'delete'),
      name: reqHeaderNameArb,
      value: reqHeaderValArb,
    }),
    { minLength: 0, maxLength: 3 },
  ),
  cloneBeforeRead: fc.boolean(),
  copyToNewRequest: fc.constantFrom<'none' | 'inherit' | 'override-body' | 'detach-signal'>(
    'none',
    'inherit',
    'override-body',
    'detach-signal',
  ),
  firstReader: readerArb,
  secondReader: readerArb,
  cloneAfterRead: fc.boolean(),
});

const REQ_STATES = [
  'method-normalization',
  'request-body-and-consume',
  'request-clone-independence',
  'request-from-request-copy',
  'request-header-guard',
  'invalid-request-args',
] as const;

function reqReached(h: RequestHistory, _trace: ReadonlyArray<Observation>, e: RequestExpected): string[] {
  const out: string[] = [];
  if (!e.init.ok) {
    out.push('invalid-request-args');
    return out;
  }
  if (h.method !== null && (h.method !== e.init.snap.method || h.method === 'BREW')) {
    out.push('method-normalization');
  }
  if (h.body.kind !== 'null' && e.bodyUsedAfterFirst === true && e.secondRead?.ok === false) {
    out.push('request-body-and-consume');
  }
  if (e.cloneBefore?.ok && e.cloneBefore.headersIsolated && e.cloneAfterReadResult?.ok === false) {
    out.push('request-clone-independence');
  }
  if (h.copyToNewRequest !== 'none' && e.copyResult?.ok) {
    out.push('request-from-request-copy');
  }
  if (
    h.headers.some(([k]) => isForbiddenRequestHeader(k)) ||
    h.headerMutations.some((m) => isForbiddenRequestHeader(m.name))
  ) {
    out.push('request-header-guard');
  }
  return out;
}

const reqConstructed = [
  {
    name: 'lowercase standard method normalizes to uppercase while custom token stays intact',
    enters: ['method-normalization'],
    build: (): RequestHistory => ({
      url: 'https://example.com/api',
      method: 'post',
      headers: [],
      body: { kind: 'str', v: '{"ok":true,"n":42}' },
      mode: null,
      credentials: null,
      cache: null,
      redirect: null,
      referrerPolicy: null,
      windowInvalid: false,
      signalKind: 'omitted',
      headerMutations: [],
      cloneBeforeRead: false,
      copyToNewRequest: 'none',
      firstReader: 'json',
      secondReader: 'text',
      cloneAfterRead: false,
    }),
  },
  {
    name: 'buffered Request body reads once, marks bodyUsed, and rejects second read',
    enters: ['request-body-and-consume'],
    build: (): RequestHistory => ({
      url: 'https://example.com/api',
      method: 'POST',
      headers: [],
      body: {
        kind: 'formData',
        entries: [
          { entryKind: 'str', name: 'field', value: 'line1\nline2' },
          { entryKind: 'file', name: 'upload', filename: 'a.txt', text: 'file-body', type: 'text/plain' },
        ],
      },
      mode: null,
      credentials: null,
      cache: null,
      redirect: null,
      referrerPolicy: null,
      windowInvalid: false,
      signalKind: 'omitted',
      headerMutations: [],
      cloneBeforeRead: false,
      copyToNewRequest: 'none',
      firstReader: 'formData',
      secondReader: 'formData',
      cloneAfterRead: true,
    }),
  },
  {
    name: 'Request clone isolates headers and body before read and rejects clone after read',
    enters: ['request-body-and-consume', 'request-clone-independence'],
    build: (): RequestHistory => ({
      url: 'https://example.com/api',
      method: 'POST',
      headers: [['X-Custom', 'v1']],
      body: {
        kind: 'usp',
        pairs: [
          ['a', '1'],
          ['b', 'hello world'],
        ],
      },
      mode: null,
      credentials: null,
      cache: null,
      redirect: null,
      referrerPolicy: null,
      windowInvalid: false,
      signalKind: 'omitted',
      headerMutations: [],
      cloneBeforeRead: true,
      copyToNewRequest: 'none',
      firstReader: 'formData',
      secondReader: 'text',
      cloneAfterRead: true,
    }),
  },
  {
    name: 'new Request from existing Request detaches signal on null and consumes inherited body',
    enters: ['request-from-request-copy'],
    build: (): RequestHistory => ({
      url: 'https://example.com/api',
      method: 'POST',
      headers: [],
      body: { kind: 'blob', text: 'blob-hi', type: 'text/csv' },
      mode: null,
      credentials: null,
      cache: null,
      redirect: null,
      referrerPolicy: null,
      windowInvalid: false,
      signalKind: 'fresh',
      headerMutations: [],
      cloneBeforeRead: false,
      copyToNewRequest: 'detach-signal',
      firstReader: 'blob',
      secondReader: 'text',
      cloneAfterRead: false,
    }),
  },
  {
    name: 'request header guard filters forbidden headers on init and mutation',
    enters: ['request-header-guard'],
    build: (): RequestHistory => ({
      url: 'https://example.com/api',
      method: 'POST',
      headers: [
        ['Cookie', 'a=1'],
        ['Host', 'v1'],
        ['Sec-Fetch-Site', 'v1'],
        ['X-Custom', 'v1'],
      ],
      body: { kind: 'str', v: 'hello' },
      mode: null,
      credentials: null,
      cache: null,
      redirect: null,
      referrerPolicy: null,
      windowInvalid: false,
      signalKind: 'omitted',
      headerMutations: [
        { op: 'set', name: 'Origin', value: 'v1' },
        { op: 'append', name: 'Proxy-Authorization', value: 'v1' },
        { op: 'set', name: 'Accept', value: 'text/plain' },
      ],
      cloneBeforeRead: false,
      copyToNewRequest: 'none',
      firstReader: 'text',
      secondReader: 'text',
      cloneAfterRead: false,
    }),
  },
  {
    name: 'forbidden method CONNECT throws TypeError',
    enters: ['invalid-request-args'],
    build: (): RequestHistory => ({
      url: 'https://example.com/api',
      method: 'CONNECT',
      headers: [],
      body: { kind: 'null' },
      mode: null,
      credentials: null,
      cache: null,
      redirect: null,
      referrerPolicy: null,
      windowInvalid: false,
      signalKind: 'omitted',
      headerMutations: [],
      cloneBeforeRead: false,
      copyToNewRequest: 'none',
      firstReader: 'text',
      secondReader: 'text',
      cloneAfterRead: false,
    }),
  },
  {
    name: 'duplicate Content-Type headers extract the last valid MIME type on Request.blob()',
    enters: ['request-body-and-consume'],
    build: (): RequestHistory => ({
      url: 'https://example.com/api',
      method: 'POST',
      headers: [
        ['Content-Type', 'v1'],
        ['Content-Type', 'application/json'],
      ],
      body: { kind: 'str', v: '{"ok":true,"n":42}' },
      mode: null,
      credentials: null,
      cache: null,
      redirect: null,
      referrerPolicy: null,
      windowInvalid: false,
      signalKind: 'omitted',
      headerMutations: [],
      cloneBeforeRead: false,
      copyToNewRequest: 'none',
      firstReader: 'blob',
      secondReader: 'text',
      cloneAfterRead: false,
    }),
  },
];

oracleProperty<RequestHistory, RequestExpected>({
  id: 'web-fetch-request-parity',
  owns: ['packages/core/src/web-fetch.js', 'packages/core/src/web-fetch-globals.js'],
  law: {
    statement:
      'For every Request construction, header mutation, clone, Request copy, and body consumption sequence, BakeNative Request produces the exact same URL, normalized method, guarded headers, bodyUsed transitions, body read outputs, and TypeError outcomes required by WHATWG Fetch §5.4.',
    authority:
      'WHATWG Fetch Standard §2.2.2 & §5.4 Request (verified differentially against Node native globalThis.Request with WHATWG request header guard).',
    limits:
      'Node 24 undici omits browser request-guard header filtering so the model applies WHATWG §2.2.2 forbidden request header filtering; ReadableStream bodies and fetch() transport are tested in web-fetch.test.ts; multipart boundary nonces are normalized for determinism.',
  },
  histories: {
    arbitrary: reqArbitrary,
    states: [...REQ_STATES],
    runs: 50,
    fixedSeeds: [20261210],
    constructed: reqConstructed,
  },
  model: requestModel,
  reached: reqReached,
  driver: requestDriver,
  check(_h, obs, e) {
    return (
      differs('driverError', 'web-fetch-request-parity', valueAt(obs, 'driverError'), undefined, 'driver threw') ??
      differs('init', 'web-fetch-request-parity', valueAt(obs, 'init'), e.init) ??
      differs('headerMutErrors', 'web-fetch-request-parity', valueAt(obs, 'headerMutErrors'), e.headerMutErrors) ??
      differs('headersAfterMut', 'web-fetch-request-parity', valueAt(obs, 'headersAfterMut'), e.headersAfterMut) ??
      differs('cloneBefore', 'web-fetch-request-parity', valueAt(obs, 'cloneBefore'), e.cloneBefore) ??
      differs('copyResult', 'web-fetch-request-parity', valueAt(obs, 'copyResult'), e.copyResult) ??
      differs('firstRead', 'web-fetch-request-parity', valueAt(obs, 'firstRead'), e.firstRead) ??
      differs(
        'bodyUsedAfterFirst',
        'web-fetch-request-parity',
        valueAt(obs, 'bodyUsedAfterFirst'),
        e.bodyUsedAfterFirst,
      ) ??
      differs('secondRead', 'web-fetch-request-parity', valueAt(obs, 'secondRead'), e.secondRead) ??
      differs(
        'cloneAfterReadResult',
        'web-fetch-request-parity',
        valueAt(obs, 'cloneAfterReadResult'),
        e.cloneAfterReadResult,
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'allows forbidden Cookie header through request header guard',
      law: 'web-fetch-request-parity',
      history: { constructed: 'request header guard filters forbidden headers on init and mutation' },
      corrupt: (trace) =>
        swap(trace, 'init', (v: RequestExpected['init']) =>
          v.ok ? { ok: true, snap: { ...v.snap, headers: [['cookie', 'a=1'], ...v.snap.headers] } } : v,
        ),
    },
    {
      name: 'allows second body read instead of rejecting with TypeError',
      law: 'web-fetch-request-parity',
      history: { constructed: 'buffered Request body reads once, marks bodyUsed, and rejects second read' },
      corrupt: (trace) => swap(trace, 'secondRead', () => ({ ok: true, kind: 'text', value: 're-read' })),
    },
    {
      name: 'allows clone() after body was already consumed',
      law: 'web-fetch-request-parity',
      history: { constructed: 'Request clone isolates headers and body before read and rejects clone after read' },
      corrupt: (trace) => swap(trace, 'cloneAfterReadResult', () => ({ ok: true, error: null })),
    },
  ],
});

// ============================================================================
// Law 2: Response parity
// ============================================================================

type ResponseFactorySpec =
  | {
      kind: 'ctor';
      body: BodySpec;
      status: number | null; // null -> omitted (200)
      statusText: string | null; // null -> omitted ('')
      headers: [string, string][];
    }
  | {
      kind: 'json';
      dataKind: 'obj' | 'arr' | 'null' | 'num' | 'str' | 'undef';
      status: number | null;
      statusText: string | null;
      headers: [string, string][];
    }
  | {
      kind: 'redirect';
      url: string;
      status: number | null; // null -> default 302
    }
  | {
      kind: 'error';
    };

interface ResponseHistory {
  factory: ResponseFactorySpec;
  headerMutations: ReqHeaderMut[];
  cloneBeforeRead: boolean;
  mutateClonedHeaders: boolean;
  firstReader: BodyReaderKind;
  secondReader: BodyReaderKind;
  cloneAfterRead: boolean;
}

interface ResponseSnap {
  type: string;
  status: number;
  ok: boolean;
  statusText: string;
  url: string;
  redirected: boolean;
  bodyUsed: boolean;
  headers: [string, string][];
  setCookies: string[];
}

interface ResponseExpected {
  init: { ok: true; snap: ResponseSnap } | { ok: false; error: string };
  headerMutErrors: (string | null)[];
  headersAfterMut: [string, string][] | null;
  cloneBefore: {
    ok: true;
    bodyUsed: boolean;
    cloneMutError: string | null;
    headersIsolated: boolean;
    read: BodyReadResult;
  } | null;
  firstRead: BodyReadResult | null;
  bodyUsedAfterFirst: boolean | null;
  secondRead: BodyReadResult | null;
  cloneAfterReadResult: { ok: boolean; error: string | null } | null;
}

function jsonPayloadOf(kind: 'obj' | 'arr' | 'null' | 'num' | 'str' | 'undef'): unknown {
  switch (kind) {
    case 'obj':
      return { ok: true, n: 7 };
    case 'arr':
      return [1, 'two', false];
    case 'null':
      return null;
    case 'num':
      return 42;
    case 'str':
      return 'hello';
    case 'undef':
      return undefined;
  }
}

function buildResponseFromFactory(
  env: {
    Response: typeof globalThis.Response;
    Blob: typeof globalThis.Blob;
    File: typeof globalThis.File;
    FormData: typeof globalThis.FormData;
    URLSearchParams: typeof globalThis.URLSearchParams;
  },
  spec: ResponseFactorySpec,
): { res: globalThis.Response; logicalBody: BodySpec } {
  switch (spec.kind) {
    case 'ctor': {
      const init: ResponseInit = {};
      let hasInit = false;
      if (spec.status !== null) {
        init.status = spec.status;
        hasInit = true;
      }
      if (spec.statusText !== null) {
        init.statusText = spec.statusText;
        hasInit = true;
      }
      if (spec.headers.length > 0) {
        init.headers = spec.headers.map(([k, v]) => [k, v]);
        hasInit = true;
      }
      const bodyInit = spec.body.kind === 'null' ? null : materializeBodyInit(env, spec.body);
      const res = hasInit ? new env.Response(bodyInit, init) : new env.Response(bodyInit);
      return { res, logicalBody: spec.body };
    }
    case 'json': {
      const init: ResponseInit = {};
      let hasInit = false;
      if (spec.status !== null) {
        init.status = spec.status;
        hasInit = true;
      }
      if (spec.statusText !== null) {
        init.statusText = spec.statusText;
        hasInit = true;
      }
      if (spec.headers.length > 0) {
        init.headers = spec.headers.map(([k, v]) => [k, v]);
        hasInit = true;
      }
      const data = jsonPayloadOf(spec.dataKind);
      const res = hasInit ? env.Response.json(data, init) : env.Response.json(data);
      return { res, logicalBody: { kind: 'str', v: JSON.stringify(data) } };
    }
    case 'redirect': {
      const res = spec.status === null ? env.Response.redirect(spec.url) : env.Response.redirect(spec.url, spec.status);
      return { res, logicalBody: { kind: 'null' } };
    }
    case 'error':
      return { res: env.Response.error(), logicalBody: { kind: 'null' } };
  }
}

function responseModel(h: ResponseHistory): ResponseExpected {
  let res: globalThis.Response;
  let logicalBody: BodySpec;
  try {
    const built = buildResponseFromFactory(globalThis, h.factory);
    res = built.res;
    logicalBody = built.logicalBody;
  } catch (error) {
    return {
      init: { ok: false, error: errorNameOf(error) },
      headerMutErrors: [],
      headersAfterMut: null,
      cloneBefore: null,
      firstRead: null,
      bodyUsedAfterFirst: null,
      secondRead: null,
      cloneAfterReadResult: null,
    };
  }

  const initSnap: ResponseSnap = {
    type: res.type,
    status: res.status,
    ok: res.ok,
    statusText: res.statusText,
    url: res.url,
    redirected: res.redirected,
    bodyUsed: res.bodyUsed,
    headers: snapshotHeaders(res.headers, false),
    setCookies: res.headers.getSetCookie(),
  };

  const headerMutErrors: (string | null)[] = [];
  for (const m of h.headerMutations) {
    try {
      if (m.op === 'delete') res.headers.delete(m.name);
      else res.headers[m.op](m.name, m.value);
      headerMutErrors.push(null);
    } catch (e) {
      headerMutErrors.push(errorNameOf(e));
    }
  }
  const headersAfterMut = snapshotHeaders(res.headers, false);
  const effectiveCt = res.headers.get('content-type');
  const isFormBody = logicalBody.kind === 'formData';
  const effectiveReader: BodyReaderKind =
    isFormBody && h.firstReader !== 'formData' && h.firstReader !== 'blob' ? 'formData' : h.firstReader;

  let cloneBefore: ResponseExpected['cloneBefore'] = null;
  if (h.cloneBeforeRead) {
    const cl = res.clone();
    let cloneMutError: string | null = null;
    if (h.mutateClonedHeaders) {
      try {
        cl.headers.set('x-clone-only', 'yes');
      } catch (e) {
        cloneMutError = errorNameOf(e);
      }
    }
    const headersIsolated = !h.mutateClonedHeaders || cloneMutError !== null || !res.headers.has('x-clone-only');
    cloneBefore = {
      ok: true,
      bodyUsed: cl.bodyUsed,
      cloneMutError,
      headersIsolated,
      read: computeModelBodyRead(logicalBody, effectiveCt, effectiveReader),
    };
  }

  const hasBody = logicalBody.kind !== 'null';
  let bodyUsed = false;

  const firstRead = computeModelBodyRead(logicalBody, effectiveCt, effectiveReader);
  if (hasBody) bodyUsed = true;
  const bodyUsedAfterFirst = bodyUsed;

  const secondReaderEff: BodyReaderKind =
    isFormBody && h.secondReader !== 'formData' && h.secondReader !== 'blob' ? 'formData' : h.secondReader;
  const secondRead: BodyReadResult = bodyUsed
    ? { ok: false, error: 'TypeError' }
    : computeModelBodyRead(logicalBody, effectiveCt, secondReaderEff);

  let cloneAfterReadResult: ResponseExpected['cloneAfterReadResult'] = null;
  if (h.cloneAfterRead) {
    cloneAfterReadResult = bodyUsed ? { ok: false, error: 'TypeError' } : { ok: true, error: null };
  }

  return {
    init: { ok: true, snap: initSnap },
    headerMutErrors,
    headersAfterMut,
    cloneBefore,
    firstRead,
    bodyUsedAfterFirst,
    secondRead,
    cloneAfterReadResult,
  };
}

async function responseDriver(h: ResponseHistory, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const env = createBakeFetchEnv();
    let res: globalThis.Response;
    let logicalBody: BodySpec;
    try {
      const built = buildResponseFromFactory(env, h.factory);
      res = built.res;
      logicalBody = built.logicalBody;
    } catch (error) {
      observe('init', { ok: false, error: errorNameOf(error) });
      observe('headerMutErrors', []);
      observe('headersAfterMut', null);
      observe('cloneBefore', null);
      observe('firstRead', null);
      observe('bodyUsedAfterFirst', null);
      observe('secondRead', null);
      observe('cloneAfterReadResult', null);
      return;
    }

    observe('init', {
      ok: true,
      snap: {
        type: res.type,
        status: res.status,
        ok: res.ok,
        statusText: res.statusText,
        url: res.url,
        redirected: res.redirected,
        bodyUsed: res.bodyUsed,
        headers: snapshotHeaders(res.headers, false),
        setCookies: res.headers.getSetCookie(),
      },
    });

    const headerMutErrors: (string | null)[] = [];
    for (const m of h.headerMutations) {
      try {
        if (m.op === 'delete') res.headers.delete(m.name);
        else res.headers[m.op](m.name, m.value);
        headerMutErrors.push(null);
      } catch (e) {
        headerMutErrors.push(errorNameOf(e));
      }
    }
    observe('headerMutErrors', headerMutErrors);
    observe('headersAfterMut', snapshotHeaders(res.headers, false));

    const isFormBody = logicalBody.kind === 'formData';
    const effectiveReader: BodyReaderKind =
      isFormBody && h.firstReader !== 'formData' && h.firstReader !== 'blob' ? 'formData' : h.firstReader;

    let cloneBefore: ResponseExpected['cloneBefore'] = null;
    if (h.cloneBeforeRead) {
      const cl = res.clone();
      let cloneMutError: string | null = null;
      if (h.mutateClonedHeaders) {
        try {
          cl.headers.set('x-clone-only', 'yes');
        } catch (e) {
          cloneMutError = errorNameOf(e);
        }
      }
      const headersIsolated = !h.mutateClonedHeaders || cloneMutError !== null || !res.headers.has('x-clone-only');
      cloneBefore = {
        ok: true,
        bodyUsed: cl.bodyUsed,
        cloneMutError,
        headersIsolated,
        read: await runBakeBodyRead(cl, env.File, effectiveReader, isFormBody),
      };
    }
    observe('cloneBefore', cloneBefore);

    const firstRead = await runBakeBodyRead(res, env.File, effectiveReader, isFormBody);
    observe('firstRead', firstRead);
    observe('bodyUsedAfterFirst', res.bodyUsed);

    const secondReaderEff: BodyReaderKind =
      isFormBody && h.secondReader !== 'formData' && h.secondReader !== 'blob' ? 'formData' : h.secondReader;
    const secondRead = await runBakeBodyRead(res, env.File, secondReaderEff, isFormBody);
    observe('secondRead', secondRead);

    let cloneAfterReadResult: ResponseExpected['cloneAfterReadResult'] = null;
    if (h.cloneAfterRead) {
      try {
        res.clone();
        cloneAfterReadResult = { ok: true, error: null };
      } catch (e) {
        cloneAfterReadResult = { ok: false, error: errorNameOf(e) };
      }
    }
    observe('cloneAfterReadResult', cloneAfterReadResult);
  } catch (error) {
    observe('driverError', error instanceof Error ? { name: error.name, message: error.message } : String(error));
  }
}

const resHeaderNameArb = fc.constantFrom('X-Custom', 'Content-Type', 'Set-Cookie', 'Cache-Control');
const resHeaderValArb = fc.constantFrom('v1', 'a=1; Path=/', 'text/plain', 'application/vnd.api+json');

const statusArb: fc.Arbitrary<number | null> = fc.option(
  fc.constantFrom(0, 199, 200, 201, 204, 205, 299, 301, 304, 404, 500, 599, 600),
  { nil: null },
);

const statusTextArb: fc.Arbitrary<string | null> = fc.option(
  fc.constantFrom('', 'OK', 'Created', 'Not Found', 'bad\ntext', 'bad\x00text'),
  { nil: null },
);

const resFactoryArb: fc.Arbitrary<ResponseFactorySpec> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      kind: fc.constant<'ctor'>('ctor'),
      body: bodySpecArb,
      status: statusArb,
      statusText: statusTextArb,
      headers: fc.array(fc.tuple(resHeaderNameArb, resHeaderValArb), { minLength: 0, maxLength: 3 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant<'json'>('json'),
      dataKind: fc.constantFrom<'obj' | 'arr' | 'null' | 'num' | 'str' | 'undef'>(
        'obj',
        'arr',
        'null',
        'num',
        'str',
        'undef',
      ),
      status: statusArb,
      statusText: statusTextArb,
      headers: fc.array(fc.tuple(resHeaderNameArb, resHeaderValArb), { minLength: 0, maxLength: 2 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'redirect'>('redirect'),
      url: fc.constantFrom('https://example.com/next', 'http://example.com/a?x=1', 'not-a-url'),
      status: fc.option(fc.constantFrom(200, 301, 302, 303, 304, 307, 308), { nil: null }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant<'error'>('error') }),
  },
);

const resArbitrary: fc.Arbitrary<ResponseHistory> = fc.record({
  factory: resFactoryArb,
  headerMutations: fc.array(
    fc.record({
      op: fc.constantFrom<'set' | 'append' | 'delete'>('set', 'append', 'delete'),
      name: resHeaderNameArb,
      value: resHeaderValArb,
    }),
    { minLength: 0, maxLength: 3 },
  ),
  cloneBeforeRead: fc.boolean(),
  mutateClonedHeaders: fc.boolean(),
  firstReader: readerArb,
  secondReader: readerArb,
  cloneAfterRead: fc.boolean(),
});

const RES_STATES = [
  'null-body-status',
  'invalid-status-or-text',
  'response-json-factory',
  'response-redirect-and-error-immutable',
  'response-body-readers-and-single-use',
  'response-clone-independence',
] as const;

const NULL_STATUSES = new Set([204, 205, 304]);

function resReached(h: ResponseHistory, _trace: ReadonlyArray<Observation>, e: ResponseExpected): string[] {
  const out: string[] = [];
  if (!e.init.ok) {
    if (e.init.error === 'RangeError') out.push('invalid-status-or-text');
    else if (
      h.factory.kind === 'ctor' &&
      h.factory.status !== null &&
      NULL_STATUSES.has(h.factory.status) &&
      h.factory.body.kind !== 'null'
    ) {
      out.push('null-body-status');
    } else if (
      (h.factory.kind === 'ctor' || h.factory.kind === 'json') &&
      h.factory.statusText !== null &&
      /[\n\x00]/.test(h.factory.statusText)
    ) {
      out.push('invalid-status-or-text');
    }
    return out;
  }

  if (NULL_STATUSES.has(e.init.snap.status)) out.push('null-body-status');
  if (h.factory.kind === 'json') out.push('response-json-factory');
  if (
    (h.factory.kind === 'redirect' || h.factory.kind === 'error') &&
    (e.headerMutErrors.some((err) => err === 'TypeError') || e.cloneBefore?.cloneMutError === 'TypeError')
  ) {
    out.push('response-redirect-and-error-immutable');
  }
  if (e.bodyUsedAfterFirst === true && e.secondRead?.ok === false && e.secondRead.error === 'TypeError') {
    out.push('response-body-readers-and-single-use');
  }
  if (e.cloneBefore?.ok && e.cloneBefore.headersIsolated && e.cloneAfterReadResult?.ok === false) {
    out.push('response-clone-independence');
  }
  return out;
}

const resConstructed = [
  {
    name: '204 null-body status accepts null body and keeps bodyUsed false',
    enters: ['null-body-status'],
    build: (): ResponseHistory => ({
      factory: { kind: 'ctor', body: { kind: 'null' }, status: 204, statusText: 'OK', headers: [] },
      headerMutations: [],
      cloneBeforeRead: true,
      mutateClonedHeaders: true,
      firstReader: 'text',
      secondReader: 'bytes',
      cloneAfterRead: true,
    }),
  },
  {
    name: '204 null-body status with non-null body throws TypeError',
    enters: ['null-body-status'],
    build: (): ResponseHistory => ({
      factory: { kind: 'ctor', body: { kind: 'str', v: 'hello' }, status: 204, statusText: null, headers: [] },
      headerMutations: [],
      cloneBeforeRead: false,
      mutateClonedHeaders: false,
      firstReader: 'text',
      secondReader: 'text',
      cloneAfterRead: false,
    }),
  },
  {
    name: 'out-of-range status 600 throws RangeError',
    enters: ['invalid-status-or-text'],
    build: (): ResponseHistory => ({
      factory: { kind: 'ctor', body: { kind: 'null' }, status: 600, statusText: null, headers: [] },
      headerMutations: [],
      cloneBeforeRead: false,
      mutateClonedHeaders: false,
      firstReader: 'text',
      secondReader: 'text',
      cloneAfterRead: false,
    }),
  },
  {
    name: 'Response.json sets application/json and parses back via json()',
    enters: ['response-json-factory', 'response-body-readers-and-single-use'],
    build: (): ResponseHistory => ({
      factory: { kind: 'json', dataKind: 'obj', status: 201, statusText: 'Created', headers: [] },
      headerMutations: [{ op: 'append', name: 'Set-Cookie', value: 'a=1; Path=/' }],
      cloneBeforeRead: true,
      mutateClonedHeaders: true,
      firstReader: 'json',
      secondReader: 'text',
      cloneAfterRead: true,
    }),
  },
  {
    name: 'Response.redirect and clone enforce immutable header guard',
    enters: ['response-redirect-and-error-immutable'],
    build: (): ResponseHistory => ({
      factory: { kind: 'redirect', url: 'https://example.com/next', status: 301 },
      headerMutations: [{ op: 'set', name: 'X-Custom', value: 'v1' }],
      cloneBeforeRead: true,
      mutateClonedHeaders: true,
      firstReader: 'text',
      secondReader: 'text',
      cloneAfterRead: false,
    }),
  },
  {
    name: 'Response.error enforces status 0, type error, and immutable header guard',
    enters: ['response-redirect-and-error-immutable'],
    build: (): ResponseHistory => ({
      factory: { kind: 'error' },
      headerMutations: [{ op: 'append', name: 'X-Custom', value: 'v1' }],
      cloneBeforeRead: true,
      mutateClonedHeaders: true,
      firstReader: 'text',
      secondReader: 'text',
      cloneAfterRead: false,
    }),
  },
  {
    name: 'Response clone isolates headers and body and rejects clone after read',
    enters: ['response-body-readers-and-single-use', 'response-clone-independence'],
    build: (): ResponseHistory => ({
      factory: {
        kind: 'ctor',
        body: {
          kind: 'formData',
          entries: [
            { entryKind: 'str', name: 'field', value: 'val1' },
            { entryKind: 'file', name: 'upload', filename: 'doc.json', text: '{"x":1}', type: 'application/json' },
          ],
        },
        status: 200,
        statusText: 'OK',
        headers: [['X-Custom', 'v1']],
      },
      headerMutations: [],
      cloneBeforeRead: true,
      mutateClonedHeaders: true,
      firstReader: 'formData',
      secondReader: 'blob',
      cloneAfterRead: true,
    }),
  },
  {
    name: 'appending invalid Content-Type preserves valid URLSearchParams MIME type on Response.blob()',
    enters: ['response-body-readers-and-single-use'],
    build: (): ResponseHistory => ({
      factory: {
        kind: 'ctor',
        body: { kind: 'usp', pairs: [['a', '1']] },
        status: null,
        statusText: null,
        headers: [],
      },
      headerMutations: [{ op: 'append', name: 'Content-Type', value: 'v1' }],
      cloneBeforeRead: false,
      mutateClonedHeaders: false,
      firstReader: 'blob',
      secondReader: 'text',
      cloneAfterRead: false,
    }),
  },
];

oracleProperty<ResponseHistory, ResponseExpected>({
  id: 'web-fetch-response-parity',
  owns: ['packages/core/src/web-fetch.js', 'packages/core/src/web-fetch-globals.js'],
  law: {
    statement:
      'For every Response construction (new Response, Response.json, Response.redirect, Response.error), header mutation, clone, and body consumption sequence, BakeNative Response produces the exact same status, ok, statusText, type, headers, immutable guard errors, bodyUsed transitions, body read outputs, and error outcomes as Node native WHATWG Response.',
    authority: 'WHATWG Fetch Standard §5.5 Response (verified differentially against Node native globalThis.Response).',
    limits:
      'ReadableStream bodies and network fetch() transport are tested in web-fetch.test.ts; random multipart boundary nonces are normalized for determinism while full FormData entries are compared via formData().',
  },
  histories: {
    arbitrary: resArbitrary,
    states: [...RES_STATES],
    runs: 50,
    fixedSeeds: [20261210],
    constructed: resConstructed,
  },
  model: responseModel,
  reached: resReached,
  driver: responseDriver,
  check(_h, obs, e) {
    return (
      differs('driverError', 'web-fetch-response-parity', valueAt(obs, 'driverError'), undefined, 'driver threw') ??
      differs('init', 'web-fetch-response-parity', valueAt(obs, 'init'), e.init) ??
      differs('headerMutErrors', 'web-fetch-response-parity', valueAt(obs, 'headerMutErrors'), e.headerMutErrors) ??
      differs('headersAfterMut', 'web-fetch-response-parity', valueAt(obs, 'headersAfterMut'), e.headersAfterMut) ??
      differs('cloneBefore', 'web-fetch-response-parity', valueAt(obs, 'cloneBefore'), e.cloneBefore) ??
      differs('firstRead', 'web-fetch-response-parity', valueAt(obs, 'firstRead'), e.firstRead) ??
      differs(
        'bodyUsedAfterFirst',
        'web-fetch-response-parity',
        valueAt(obs, 'bodyUsedAfterFirst'),
        e.bodyUsedAfterFirst,
      ) ??
      differs('secondRead', 'web-fetch-response-parity', valueAt(obs, 'secondRead'), e.secondRead) ??
      differs(
        'cloneAfterReadResult',
        'web-fetch-response-parity',
        valueAt(obs, 'cloneAfterReadResult'),
        e.cloneAfterReadResult,
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'allows mutating headers on immutable Response.redirect',
      law: 'web-fetch-response-parity',
      history: { constructed: 'Response.redirect and clone enforce immutable header guard' },
      corrupt: (trace) => swap(trace, 'headerMutErrors', () => [null]),
    },
    {
      name: 'accepts non-null body with 204 status instead of throwing TypeError',
      law: 'web-fetch-response-parity',
      history: { constructed: '204 null-body status with non-null body throws TypeError' },
      corrupt: (trace) =>
        swap(trace, 'init', () => ({
          ok: true,
          snap: {
            type: 'default',
            status: 204,
            ok: true,
            statusText: '',
            url: '',
            redirected: false,
            bodyUsed: false,
            headers: [],
            setCookies: [],
          },
        })),
    },
    {
      name: 'allows second body read on Response instead of rejecting with TypeError',
      law: 'web-fetch-response-parity',
      history: { constructed: 'Response.json sets application/json and parses back via json()' },
      corrupt: (trace) => swap(trace, 'secondRead', () => ({ ok: true, kind: 'text', value: '{"ok":true,"n":7}' })),
    },
  ],
});
