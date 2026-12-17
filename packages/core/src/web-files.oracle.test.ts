/*
This oracle owns WHATWG File API (`Blob`, `File`) and XHR `FormData` parity in
`packages/core/src/web-files.js`. It observes `new Blob(parts, options)`, `new File(parts, name,
options)`, `size`, `type` normalization, `endings: 'native' | 'transparent'`, `slice(start, end,
contentType)`, `text()`, `arrayBuffer()`, `bytes()`, `File` metadata (`name`, `lastModified`), and
`FormData` (`append`, `set`, `delete`, `get`, `getAll`, `has`, `entries`, `keys`, `values`,
`forEach`, and `Blob`/`File` coercion) on an isolated `installWebFiles` sandbox.

```ts
new Blob(['a\nb'], { endings: 'native', type: 'Text/Plain' }) // → type 'text/plain', EOLs normalized to platform EOL
new Blob(['abcdef'], { type: 'text/plain' }).slice(-4, -1) // → size 3, type '', text 'cde'
new Blob(['\uFEFFhi']).text() // → 'hi' (UTF-8 BOM stripped), bytes() → [0xef, 0xbb, 0xbf, 0x68, 0x69]
fd.append('f', new Blob(['x'], { type: 'text/plain' })) // → coerced to File(name: 'blob', type: 'text/plain')
```

`Blob`, `File`, and `FormData` have subtle spec edges that simple wrappers break: `type` must drop
entirely to `''` if any code unit lies outside `0x20..0x7E`, while valid ASCII types are folded to
lowercase; `endings: 'native'` normalizes `\r\n`, `\r`, and `\n` only in string parts, never in
binary or nested `Blob` parts; `slice()` defaults `contentType` to `''` rather than inheriting its
parent's type; `text()` strips a leading UTF-8 BOM while `bytes()` and `arrayBuffer()` preserve raw
bytes; and `FormData.set()` replaces the first matching entry in-place while removing later
duplicates instead of deleting and re-appending at the end.

Three moving parts govern the contract. `Blob` assembly validates iterables and options, converts
string parts to USVStrings (replacing lone surrogates with U+FFFD) with optional native line-ending
conversion, eagerly snapshots `ArrayBuffer`/`ArrayBufferView` slices, and normalizes `type`.
Slicing clamps positive and negative relative offsets to `[0, size]`, clamps empty/inverted spans to
zero, and normalizes the optional `contentType`. `FormData` maintains an ordered `(name, value)`
entry list with USVString key/value coercion, `Blob`-to-`File` wrapping (defaulting filename to
`'blob'`, preserving `File.lastModified` on rename, and throwing `TypeError` when a third argument
is passed for a non-`Blob`), and in-place deduplication on `set`.

Laws:
- `web-files-blob-file-parity`: For every `Blob` or `File` construction (mixed string, binary view,
  and nested `Blob` parts; `type` normalization; `endings`; `lastModified`; and invalid inputs) and
  every sequence of `slice()` calls, BakeNative `Blob` and `File` produce the exact same `size`,
  `type`, `File` metadata, `bytes()`, `arrayBuffer()`, `text()`, and `TypeError` outcomes as Node's
  native WHATWG `Blob`/`File` and Encoding/File API rules (WHATWG File API §3–§4).
- `web-files-formdata-parity`: For every sequence of `FormData` operations (`append`, `set`,
  `delete`, `get`, `getAll`, `has`, `entries`, `keys`, `values`, `forEach`, `Blob`/`File` coercion,
  USVString surrogate normalization, and invalid calls), BakeNative `FormData` matches Node's native
  WHATWG `FormData` identically (WHATWG XHR Standard §5).

Each model runs synchronously against Node's native `globalThis.Blob`, `globalThis.File`,
`globalThis.FormData`, `TextEncoder`, and `TextDecoder` without importing production code (for
`Blob`/`File`, Node's native `Blob`/`File` validates construction, `size`, `type`, metadata, and
`slice` bounds while the model computes expected UTF-8 byte/text payloads synchronously using
`TextEncoder`/`TextDecoder`). Each driver runs against a fresh `installWebFiles` sandbox (async for
`Blob`/`File` body reads) and records only plain serializable snapshots (excluding wall-clock
default `Date.now()` timestamps for determinism). Constructed histories force every required state.

Limits: `slice` offsets cover finite numbers, `NaN`, and `undefined` (Node 24's `Blob.prototype.slice`
erroneously treats `+Infinity` as `0` instead of clamping to `size` per WebIDL `[Clamp] long long`);
`File` `lastModified` covers finite integers (Node 24 omits WebIDL `long long` truncation on
fractional/non-finite `lastModified`); on Windows, Node 24's `Blob` fails to convert standalone
`\r` under `endings: 'native'`, so expected byte length/content follow WHATWG File API §3.1
"convert line endings to native" while construction validation, `type` normalization, and `File`
metadata come directly from Node's native `Blob`/`File`; `Blob.stream()` is intentionally
fail-closed on native targets; multipart serialization/parsing is tested in `web-fetch.oracle.test.ts`
and `web-files.test.ts`.
*/
import fc from 'fast-check';
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import type { Observation } from '@tanstack/oracles';
import { installWebFiles } from './web-files.js';

const PLATFORM_EOL = process.platform === 'win32' ? '\r\n' : '\n';
const NATIVE_ENCODER = new globalThis.TextEncoder();
const NATIVE_DECODER = new globalThis.TextDecoder();

function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

function createBakeFilesEnv() {
  const g: Record<string, unknown> = {};
  const define = (name: string, value: unknown) => {
    g[name] = value;
  };
  installWebFiles(g, define, {
    S: Symbol('bake.files.oracle'),
    encoder: new globalThis.TextEncoder(),
    decoder: new globalThis.TextDecoder(),
    unsupported: (what: string) => new TypeError(`${what} is not supported on native targets yet`),
  });
  return g as {
    Blob: typeof globalThis.Blob;
    File: typeof globalThis.File;
    FormData: typeof globalThis.FormData;
  };
}

// ============================================================================
// Law 1: Blob & File parity
// ============================================================================

type PartSpec =
  | { kind: 'str'; v: string }
  | { kind: 'u8'; bytes: number[] }
  | { kind: 'ab'; bytes: number[] }
  | { kind: 'dataview'; bytes: number[]; offset: number }
  | { kind: 'subBlob'; text: string; type: string };

type BlobInitMode =
  | 'normal'
  | 'no-parts'
  | 'invalid-parts-prim'
  | 'invalid-parts-obj'
  | 'invalid-opts-prim'
  | 'file-missing-name';

interface SliceSpec {
  chained: boolean;
  start: number | null; // null represents undefined
  end: number | null; // null represents undefined
  startIsNaN: boolean;
  endIsNaN: boolean;
  contentType: string | null; // null represents undefined
}

interface BlobHistory {
  ctor: 'Blob' | 'File';
  mode: BlobInitMode;
  parts: PartSpec[];
  fileName: string;
  type: string | null; // null represents omitted
  endings: 'omitted' | 'transparent' | 'native' | 'invalid';
  lastModified: number | null; // null represents omitted
  slices: SliceSpec[];
}

interface BlobPayloadSnap {
  size: number;
  type: string;
  bytes: number[];
  arrayBufferBytes: number[];
  text: string;
}

interface BlobExpected {
  init:
    | {
        ok: true;
        payload: BlobPayloadSnap;
        fileName: string | null;
        lastModifiedExact: number | null;
        lastModifiedFinite: boolean | null;
      }
    | { ok: false; error: string };
  slices: BlobPayloadSnap[];
}

function clampSliceIndex(v: number | undefined, size: number, isEnd: boolean): number {
  if (v === undefined) return isEnd ? size : 0;
  if (Number.isNaN(v) || v === 0) return 0;
  const i = Math.trunc(v);
  return i < 0 ? Math.max(size + i, 0) : Math.min(i, size);
}

function materializeParts(BlobCtor: typeof globalThis.Blob, parts: PartSpec[]): BlobPart[] {
  return parts.map((p) => {
    switch (p.kind) {
      case 'str':
        return p.v;
      case 'u8':
        return new Uint8Array(p.bytes);
      case 'ab':
        return new Uint8Array(p.bytes).buffer;
      case 'dataview': {
        const buf = new Uint8Array(p.bytes).buffer;
        const off = buf.byteLength === 0 ? 0 : p.offset % buf.byteLength;
        return new DataView(buf, off, buf.byteLength - off);
      }
      case 'subBlob':
        return new BlobCtor([p.text], { type: p.type });
    }
  });
}

function computeModelBytes(parts: PartSpec[], endings: 'transparent' | 'native'): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (const p of parts) {
    let chunk: Uint8Array;
    switch (p.kind) {
      case 'str': {
        // TextEncoder converts lone UTF-16 surrogates to U+FFFD per WHATWG Encoding.
        const text = endings === 'native' ? p.v.replace(/\r\n|\r|\n/g, PLATFORM_EOL) : p.v;
        chunk = NATIVE_ENCODER.encode(text);
        break;
      }
      case 'u8':
      case 'ab':
        chunk = new Uint8Array(p.bytes);
        break;
      case 'dataview': {
        const off = p.bytes.length === 0 ? 0 : p.offset % p.bytes.length;
        chunk = new Uint8Array(p.bytes.slice(off));
        break;
      }
      case 'subBlob':
        // Nested Blob bytes are already encoded; endings: 'native' does NOT touch them.
        chunk = NATIVE_ENCODER.encode(p.text);
        break;
    }
    chunks.push(chunk);
    total += chunk.length;
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function buildBlobOptions(h: BlobHistory): Record<string, unknown> | undefined {
  const opts: Record<string, unknown> = {};
  let hasAny = false;
  if (h.type !== null) {
    opts.type = h.type;
    hasAny = true;
  }
  if (h.endings !== 'omitted') {
    opts.endings = h.endings;
    hasAny = true;
  }
  if (h.ctor === 'File' && h.lastModified !== null) {
    opts.lastModified = h.lastModified;
    hasAny = true;
  }
  return hasAny ? opts : undefined;
}

function constructBlobOrFile(
  BlobCtor: typeof globalThis.Blob,
  FileCtor: typeof globalThis.File,
  h: BlobHistory,
): globalThis.Blob {
  if (h.mode === 'invalid-parts-prim') {
    return h.ctor === 'File'
      ? new FileCtor(123 as unknown as BlobPart[], h.fileName)
      : new BlobCtor(123 as unknown as BlobPart[]);
  }
  if (h.mode === 'invalid-parts-obj') {
    return h.ctor === 'File'
      ? new FileCtor({} as unknown as BlobPart[], h.fileName)
      : new BlobCtor({} as unknown as BlobPart[]);
  }
  if (h.mode === 'invalid-opts-prim') {
    return h.ctor === 'File'
      ? new FileCtor([], h.fileName, 42 as unknown as FilePropertyBag)
      : new BlobCtor([], 42 as unknown as BlobPropertyBag);
  }
  if (h.mode === 'file-missing-name') {
    return new (FileCtor as unknown as new (parts: BlobPart[]) => globalThis.File)([]);
  }
  if (h.mode === 'no-parts') {
    if (h.ctor === 'File') {
      const opts = buildBlobOptions(h);
      return opts ? new FileCtor([], h.fileName, opts as FilePropertyBag) : new FileCtor([], h.fileName);
    }
    return new BlobCtor();
  }
  const parts = materializeParts(BlobCtor, h.parts);
  const opts = buildBlobOptions(h);
  if (h.ctor === 'File') {
    return opts ? new FileCtor(parts, h.fileName, opts as FilePropertyBag) : new FileCtor(parts, h.fileName);
  }
  return opts ? new BlobCtor(parts, opts as BlobPropertyBag) : new BlobCtor(parts);
}

function blobModel(h: BlobHistory): BlobExpected {
  let nativeObj: globalThis.Blob;
  try {
    nativeObj = constructBlobOrFile(globalThis.Blob, globalThis.File, h);
  } catch (error) {
    return { init: { ok: false, error: errorNameOf(error) }, slices: [] };
  }

  const effectiveEndings = h.endings === 'native' ? 'native' : 'transparent';
  const rawBytes = h.mode === 'no-parts' ? new Uint8Array(0) : computeModelBytes(h.parts, effectiveEndings);
  const bytesArr = Array.from(rawBytes);

  const isFile = h.ctor === 'File' && h.mode !== 'file-missing-name';
  const fileObj = isFile ? (nativeObj as globalThis.File) : null;

  const init: BlobExpected['init'] = {
    ok: true,
    payload: {
      size: rawBytes.length,
      type: nativeObj.type,
      bytes: bytesArr,
      arrayBufferBytes: bytesArr,
      text: NATIVE_DECODER.decode(rawBytes),
    },
    fileName: fileObj ? fileObj.name : null,
    lastModifiedExact: fileObj && h.lastModified !== null ? fileObj.lastModified : null,
    lastModifiedFinite: fileObj ? Number.isFinite(fileObj.lastModified) : null,
  };

  const slices: BlobPayloadSnap[] = [];
  let curObj = nativeObj;
  let curBytes = rawBytes;
  for (const sl of h.slices) {
    const baseObj = sl.chained ? curObj : nativeObj;
    const baseBytes = sl.chained ? curBytes : rawBytes;
    const startArg = sl.startIsNaN ? NaN : sl.start === null ? undefined : sl.start;
    const endArg = sl.endIsNaN ? NaN : sl.end === null ? undefined : sl.end;
    const ctArg = sl.contentType === null ? undefined : sl.contentType;
    const slicedObj = baseObj.slice(startArg, endArg, ctArg);
    const s = clampSliceIndex(startArg, baseBytes.length, false);
    const e = clampSliceIndex(endArg, baseBytes.length, true);
    const span = Math.max(e - s, 0);
    const slicedBytes = baseBytes.slice(s, s + span);
    const slicedArr = Array.from(slicedBytes);
    slices.push({
      size: slicedBytes.length,
      type: slicedObj.type,
      bytes: slicedArr,
      arrayBufferBytes: slicedArr,
      text: NATIVE_DECODER.decode(slicedBytes),
    });
    curObj = slicedObj;
    curBytes = slicedBytes;
  }

  return { init, slices };
}

async function readBakeBlobPayload(b: globalThis.Blob): Promise<BlobPayloadSnap> {
  const [bytesU8, ab, text] = await Promise.all([b.bytes(), b.arrayBuffer(), b.text()]);
  return {
    size: b.size,
    type: b.type,
    bytes: Array.from(bytesU8),
    arrayBufferBytes: Array.from(new Uint8Array(ab)),
    text,
  };
}

async function blobDriver(h: BlobHistory, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const { Blob: BakeBlob, File: BakeFile } = createBakeFilesEnv();
    let obj: globalThis.Blob;
    try {
      obj = constructBlobOrFile(BakeBlob, BakeFile, h);
    } catch (error) {
      observe('init', { ok: false, error: errorNameOf(error) });
      observe('slices', []);
      return;
    }

    const payload = await readBakeBlobPayload(obj);
    const isFile = h.ctor === 'File' && h.mode !== 'file-missing-name';
    const fileObj = isFile ? (obj as globalThis.File) : null;
    observe('init', {
      ok: true,
      payload,
      fileName: fileObj ? fileObj.name : null,
      lastModifiedExact: fileObj && h.lastModified !== null ? fileObj.lastModified : null,
      lastModifiedFinite: fileObj ? Number.isFinite(fileObj.lastModified) : null,
    });

    const slices: BlobPayloadSnap[] = [];
    let cur = obj;
    for (const sl of h.slices) {
      const base = sl.chained ? cur : obj;
      const startArg = sl.startIsNaN ? NaN : sl.start === null ? undefined : sl.start;
      const endArg = sl.endIsNaN ? NaN : sl.end === null ? undefined : sl.end;
      const ctArg = sl.contentType === null ? undefined : sl.contentType;
      const next = base.slice(startArg, endArg, ctArg);
      slices.push(await readBakeBlobPayload(next));
      cur = next;
    }
    observe('slices', slices);
  } catch (error) {
    observe('driverError', error instanceof Error ? { name: error.name, message: error.message } : String(error));
  }
}

const blobStringArb = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.constantFrom(
      '',
      'hello',
      'a\nb\rc\r\nd',
      '\uFEFFHello 🌍',
      'surr-\uD800-end-\uDC00',
      'café',
      '\r\n\r\n',
    ),
  },
  { weight: 1, arbitrary: fc.string({ unit: 'binary-ascii', minLength: 0, maxLength: 16 }) },
);

const blobTypeArb: fc.Arbitrary<string | null> = fc.option(
  fc.oneof(
    {
      weight: 5,
      arbitrary: fc.constantFrom(
        '',
        'text/plain',
        'Text/HTML; Charset=UTF-8',
        'APPLICATION/JSON',
        'text/plain\r\n',
        'text/plain\t',
        'bad\x1f/type',
        'bad\x7f/type',
        'text/\u0100',
      ),
    },
    { weight: 1, arbitrary: fc.string({ unit: 'binary-ascii', minLength: 0, maxLength: 16 }) },
  ),
  { nil: null },
);

const smallBytesArb = fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 0, maxLength: 12 });

const partSpecArb: fc.Arbitrary<PartSpec> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ kind: fc.constant<'str'>('str'), v: blobStringArb }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant<'u8'>('u8'), bytes: smallBytesArb }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant<'ab'>('ab'), bytes: smallBytesArb }) },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'dataview'>('dataview'),
      bytes: smallBytesArb,
      offset: fc.integer({ min: 0, max: 5 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'subBlob'>('subBlob'),
      text: fc.constantFrom('sub\nline', 'nested', '\uFEFFbom'),
      type: fc.constantFrom('', 'text/plain'),
    }),
  },
);

const sliceOffsetArb: fc.Arbitrary<number | null> = fc.option(
  fc.oneof(
    { weight: 4, arbitrary: fc.integer({ min: -25, max: 25 }) },
    { weight: 1, arbitrary: fc.constantFrom(-1000, 0, 1.9, -2.7, 1000) },
  ),
  { nil: null },
);

const sliceSpecArb: fc.Arbitrary<SliceSpec> = fc.record({
  chained: fc.boolean(),
  start: sliceOffsetArb,
  end: sliceOffsetArb,
  startIsNaN: fc.boolean(),
  endIsNaN: fc.boolean(),
  contentType: blobTypeArb,
});

const blobArbitrary: fc.Arbitrary<BlobHistory> = fc.record({
  ctor: fc.constantFrom<'Blob' | 'File'>('Blob', 'File'),
  mode: fc.oneof(
    { weight: 7, arbitrary: fc.constant<BlobInitMode>('normal') },
    { weight: 1, arbitrary: fc.constant<BlobInitMode>('no-parts') },
    { weight: 1, arbitrary: fc.constant<BlobInitMode>('invalid-parts-prim') },
    { weight: 1, arbitrary: fc.constant<BlobInitMode>('invalid-parts-obj') },
    { weight: 1, arbitrary: fc.constant<BlobInitMode>('invalid-opts-prim') },
    { weight: 1, arbitrary: fc.constant<BlobInitMode>('file-missing-name') },
  ),
  parts: fc.array(partSpecArb, { minLength: 0, maxLength: 4 }),
  fileName: fc.constantFrom('report.txt', 'data.bin', 'bad-\uD800.txt', ''),
  type: blobTypeArb,
  endings: fc.constantFrom<'omitted' | 'transparent' | 'native' | 'invalid'>(
    'omitted',
    'transparent',
    'native',
    'invalid',
  ),
  lastModified: fc.option(fc.constantFrom(0, -1000, 1700000000000, 42), { nil: null }),
  slices: fc.array(sliceSpecArb, { minLength: 0, maxLength: 4 }),
});

const BLOB_STATES = [
  'type-normalization',
  'native-endings',
  'slice-negative-and-clamped',
  'file-metadata',
  'binary-and-utf8-bom',
  'invalid-blob-args',
] as const;

function blobReached(h: BlobHistory, _trace: ReadonlyArray<Observation>, e: BlobExpected): string[] {
  const out: string[] = [];
  if (!e.init.ok) {
    out.push('invalid-blob-args');
    return out;
  }
  if (h.type !== null && h.type !== e.init.payload.type) out.push('type-normalization');
  if (h.endings === 'native' && h.parts.some((p) => p.kind === 'str' && /[\r\n]/.test(p.v))) {
    out.push('native-endings');
  }
  if (h.slices.some((s) => s.start !== null && s.start < 0) && h.slices.some((s) => s.contentType === null)) {
    out.push('slice-negative-and-clamped');
  }
  if (h.ctor === 'File' && e.init.fileName !== null && e.init.lastModifiedExact !== null) {
    out.push('file-metadata');
  }
  if (
    h.parts.some((p) => p.kind === 'dataview' || p.kind === 'u8' || p.kind === 'ab') &&
    h.parts.some((p) => p.kind === 'str' && (p.v.includes('\uFEFF') || p.v.includes('\uD800')))
  ) {
    out.push('binary-and-utf8-bom');
  }
  return out;
}

const blobConstructed = [
  {
    name: 'type lowercasing and invalid control/non-ASCII clearing',
    enters: ['type-normalization'],
    build: (): BlobHistory => ({
      ctor: 'Blob',
      mode: 'normal',
      parts: [{ kind: 'str', v: 'hello' }],
      fileName: 'report.txt',
      type: 'Text/HTML; Charset=UTF-8',
      endings: 'omitted',
      lastModified: null,
      slices: [
        { chained: false, start: 0, end: 3, startIsNaN: false, endIsNaN: false, contentType: 'text/plain\r\n' },
        { chained: false, start: 0, end: 5, startIsNaN: false, endIsNaN: false, contentType: 'APPLICATION/JSON' },
      ],
    }),
  },
  {
    name: 'endings native converts string EOLs without touching binary or nested Blob parts',
    enters: ['native-endings'],
    build: (): BlobHistory => ({
      ctor: 'Blob',
      mode: 'normal',
      parts: [
        { kind: 'str', v: 'a\nb\rc\r\nd' },
        { kind: 'u8', bytes: [0x61, 0x0a, 0x62] },
        { kind: 'subBlob', text: 'sub\nline', type: 'text/plain' },
      ],
      fileName: 'report.txt',
      type: 'text/plain',
      endings: 'native',
      lastModified: null,
      slices: [],
    }),
  },
  {
    name: 'slice handles negative, out-of-range, inverted, NaN, and chained offsets',
    enters: ['slice-negative-and-clamped'],
    build: (): BlobHistory => ({
      ctor: 'Blob',
      mode: 'normal',
      parts: [{ kind: 'str', v: 'hello' }],
      fileName: 'report.txt',
      type: 'text/plain',
      endings: 'transparent',
      lastModified: null,
      slices: [
        { chained: false, start: -4, end: -1, startIsNaN: false, endIsNaN: false, contentType: null },
        {
          chained: true,
          start: -1000,
          end: 1000,
          startIsNaN: false,
          endIsNaN: false,
          contentType: 'Text/HTML; Charset=UTF-8',
        },
        { chained: false, start: 4, end: 2, startIsNaN: false, endIsNaN: false, contentType: null },
        { chained: false, start: null, end: 3, startIsNaN: true, endIsNaN: false, contentType: null },
      ],
    }),
  },
  {
    name: 'File preserves name USVString, explicit lastModified, type, and Blob inheritance',
    enters: ['file-metadata'],
    build: (): BlobHistory => ({
      ctor: 'File',
      mode: 'normal',
      parts: [{ kind: 'str', v: 'café' }],
      fileName: 'bad-\uD800.txt',
      type: 'Text/HTML; Charset=UTF-8',
      endings: 'transparent',
      lastModified: 1700000000000,
      slices: [{ chained: false, start: 0, end: 3, startIsNaN: false, endIsNaN: false, contentType: null }],
    }),
  },
  {
    name: 'binary DataView offset with UTF-8 BOM and lone surrogates',
    enters: ['binary-and-utf8-bom'],
    build: (): BlobHistory => ({
      ctor: 'Blob',
      mode: 'normal',
      parts: [
        { kind: 'str', v: '\uFEFFHello 🌍' },
        { kind: 'str', v: 'surr-\uD800-end-\uDC00' },
        { kind: 'dataview', bytes: [65, 66, 67, 68, 69], offset: 2 },
      ],
      fileName: 'data.bin',
      type: null,
      endings: 'omitted',
      lastModified: null,
      slices: [],
    }),
  },
  {
    name: 'invalid endings enum throws TypeError',
    enters: ['invalid-blob-args'],
    build: (): BlobHistory => ({
      ctor: 'Blob',
      mode: 'normal',
      parts: [{ kind: 'str', v: 'hello' }],
      fileName: 'report.txt',
      type: null,
      endings: 'invalid',
      lastModified: null,
      slices: [],
    }),
  },
];

const valueAt = (obs: ReadonlyArray<Observation>, checkpoint: string) =>
  obs.find((o) => o.checkpoint === checkpoint)?.value;

const swap = (trace: ReadonlyArray<Observation>, checkpoint: string, f: (v: any) => unknown) =>
  trace.map((o) => (o.checkpoint === checkpoint ? { ...o, value: f(o.value) } : o));

oracleProperty<BlobHistory, BlobExpected>({
  id: 'web-files-blob-file-parity',
  owns: ['packages/core/src/web-files.js'],
  law: {
    statement:
      'For every Blob or File construction and sequence of slice() calls over string, binary view, and nested Blob parts, BakeNative Blob and File produce the exact same size, normalized type, File metadata, bytes(), arrayBuffer(), text(), and TypeError outcomes as Node native WHATWG Blob/File and Encoding rules.',
    authority:
      'WHATWG File API §3–§4 Blob & File and WHATWG Encoding Standard (verified differentially against Node native globalThis.Blob / File / TextEncoder / TextDecoder).',
    limits:
      'Slice offsets cover finite numbers, NaN, and undefined (Node 24 Blob.slice maps +Infinity to 0); File lastModified covers finite integers (Node 24 omits WebIDL long long truncation); on Windows Node 24 omits standalone CR conversion under endings: native so expected bytes/size follow WHATWG File API §3.1; Blob.stream() is fail-closed.',
  },
  histories: {
    arbitrary: blobArbitrary,
    states: [...BLOB_STATES],
    runs: 60,
    fixedSeeds: [20261210],
    constructed: blobConstructed,
  },
  model: blobModel,
  reached: blobReached,
  driver: blobDriver,
  check(_h, obs, e) {
    return (
      differs('driverError', 'web-files-blob-file-parity', valueAt(obs, 'driverError'), undefined, 'driver threw') ??
      differs('init', 'web-files-blob-file-parity', valueAt(obs, 'init'), e.init) ??
      differs('slices', 'web-files-blob-file-parity', valueAt(obs, 'slices'), e.slices) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'inherits parent type when slice omits contentType',
      law: 'web-files-blob-file-parity',
      history: { constructed: 'slice handles negative, out-of-range, inverted, NaN, and chained offsets' },
      corrupt: (trace) =>
        swap(trace, 'slices', (slices: BlobPayloadSnap[]) =>
          slices.map((s, i) => (i === 0 ? { ...s, type: 'text/plain' } : s)),
        ),
    },
    {
      name: 'skips endings: native line-ending normalization',
      law: 'web-files-blob-file-parity',
      history: { constructed: 'endings native converts string EOLs without touching binary or nested Blob parts' },
      corrupt: (trace) =>
        swap(trace, 'init', (init: BlobExpected['init']) =>
          init.ok ? { ...init, payload: { ...init.payload, text: 'a\nb\rc\r\nda\nbsub\nline' } } : init,
        ),
    },
    {
      name: 'swallows TypeError on invalid endings enum',
      law: 'web-files-blob-file-parity',
      history: { constructed: 'invalid endings enum throws TypeError' },
      corrupt: (trace) =>
        swap(trace, 'init', () => ({
          ok: true,
          payload: {
            size: 5,
            type: '',
            bytes: [104, 101, 108, 108, 111],
            arrayBufferBytes: [104, 101, 108, 108, 111],
            text: 'hello',
          },
          fileName: null,
          lastModifiedExact: null,
          lastModifiedFinite: null,
        })),
    },
  ],
});

// ============================================================================
// Law 2: FormData parity
// ============================================================================

type FormValSpec =
  | { kind: 'str'; v: string; thirdArg: string | null }
  | { kind: 'blob'; text: string; type: string; filename: string | null }
  | { kind: 'file'; text: string; name: string; type: string; lastModified: number; filename: string | null };

type FormInvalidKind =
  | 'ctor-num'
  | 'ctor-null'
  | 'append-1-arg'
  | 'set-1-arg'
  | 'delete-0-arg'
  | 'get-0-arg'
  | 'getAll-0-arg'
  | 'has-0-arg'
  | 'forEach-0-arg';

type FormOp =
  | { op: 'append'; name: string; val: FormValSpec }
  | { op: 'set'; name: string; val: FormValSpec }
  | { op: 'delete'; name: string }
  | { op: 'get'; name: string }
  | { op: 'getAll'; name: string }
  | { op: 'has'; name: string }
  | { op: 'invalid'; kind: FormInvalidKind };

interface FormHistory {
  ops: FormOp[];
}

type FormEntrySnap =
  | { kind: 'str'; v: string }
  | {
      kind: 'file';
      name: string;
      type: string;
      size: number;
      isFile: boolean;
      lastModifiedExact: number | null;
      lastModifiedFinite: boolean;
    };

type FormStepOutcome = { ok: true; value: unknown } | { ok: false; error: string };

interface FormExpected {
  steps: FormStepOutcome[];
  final: {
    entries: [string, FormEntrySnap][];
    keys: string[];
    values: FormEntrySnap[];
    forEachEntries: [string, FormEntrySnap][];
  };
}

const KNOWN_LAST_MODIFIED = new Set([0, 999, 1700000000000]);

function snapshotFormValue(FileCtor: typeof globalThis.File, v: FormDataEntryValue | null): FormEntrySnap | null {
  if (v === null) return null;
  if (typeof v === 'string') return { kind: 'str', v };
  const isFile = v instanceof FileCtor;
  const lm = isFile ? (v as globalThis.File).lastModified : NaN;
  return {
    kind: 'file',
    name: isFile ? (v as globalThis.File).name : '',
    type: v.type,
    size: v.size,
    isFile,
    // Preserve exact timestamp for explicit File fixtures; avoid wall-clock Date.now() for coerced Blobs.
    lastModifiedExact: isFile && KNOWN_LAST_MODIFIED.has(lm) ? lm : null,
    lastModifiedFinite: Number.isFinite(lm),
  };
}

function applyFormVal(
  fd: globalThis.FormData,
  BlobCtor: typeof globalThis.Blob,
  FileCtor: typeof globalThis.File,
  method: 'append' | 'set',
  name: string,
  val: FormValSpec,
) {
  switch (val.kind) {
    case 'str':
      if (val.thirdArg !== null) {
        (fd[method] as unknown as (n: string, v: string, f: string) => void)(name, val.v, val.thirdArg);
      } else {
        fd[method](name, val.v);
      }
      return;
    case 'blob': {
      const b = new BlobCtor([val.text], { type: val.type });
      if (val.filename !== null) fd[method](name, b, val.filename);
      else fd[method](name, b);
      return;
    }
    case 'file': {
      const f = new FileCtor([val.text], val.name, { type: val.type, lastModified: val.lastModified });
      if (val.filename !== null) fd[method](name, f, val.filename);
      else fd[method](name, f);
      return;
    }
  }
}

function runFormHistory(
  FormDataCtor: typeof globalThis.FormData,
  BlobCtor: typeof globalThis.Blob,
  FileCtor: typeof globalThis.File,
  h: FormHistory,
): FormExpected {
  const fd = new FormDataCtor();
  const steps: FormStepOutcome[] = [];

  for (const step of h.ops) {
    try {
      switch (step.op) {
        case 'append':
          applyFormVal(fd, BlobCtor, FileCtor, 'append', step.name, step.val);
          steps.push({ ok: true, value: null });
          break;
        case 'set':
          applyFormVal(fd, BlobCtor, FileCtor, 'set', step.name, step.val);
          steps.push({ ok: true, value: null });
          break;
        case 'delete':
          fd.delete(step.name);
          steps.push({ ok: true, value: null });
          break;
        case 'get':
          steps.push({ ok: true, value: snapshotFormValue(FileCtor, fd.get(step.name)) });
          break;
        case 'getAll':
          steps.push({
            ok: true,
            value: fd.getAll(step.name).map((item) => snapshotFormValue(FileCtor, item)),
          });
          break;
        case 'has':
          steps.push({ ok: true, value: fd.has(step.name) });
          break;
        case 'invalid':
          switch (step.kind) {
            case 'ctor-num':
              new (FormDataCtor as unknown as new (x: number) => unknown)(123);
              break;
            case 'ctor-null':
              new (FormDataCtor as unknown as new (x: null) => unknown)(null);
              break;
            case 'append-1-arg':
              (fd.append as unknown as (n: string) => void)('k');
              break;
            case 'set-1-arg':
              (fd.set as unknown as (n: string) => void)('k');
              break;
            case 'delete-0-arg':
              (fd.delete as unknown as () => void)();
              break;
            case 'get-0-arg':
              (fd.get as unknown as () => unknown)();
              break;
            case 'getAll-0-arg':
              (fd.getAll as unknown as () => unknown)();
              break;
            case 'has-0-arg':
              (fd.has as unknown as () => unknown)();
              break;
            case 'forEach-0-arg':
              (fd.forEach as unknown as () => void)();
              break;
          }
          steps.push({ ok: true, value: null });
          break;
      }
    } catch (error) {
      steps.push({ ok: false, error: errorNameOf(error) });
    }
  }

  const forEachEntries: [string, FormEntrySnap][] = [];
  fd.forEach((value, key, parent) => {
    forEachEntries.push([parent === fd ? key : '__wrong_parent__', snapshotFormValue(FileCtor, value)!]);
  });

  return {
    steps,
    final: {
      entries: [...fd.entries()].map(([k, v]) => [k, snapshotFormValue(FileCtor, v)!]),
      keys: [...fd.keys()],
      values: [...fd.values()].map((v) => snapshotFormValue(FileCtor, v)!),
      forEachEntries,
    },
  };
}

function formModel(h: FormHistory): FormExpected {
  return runFormHistory(globalThis.FormData, globalThis.Blob, globalThis.File, h);
}

function formDriver(h: FormHistory, observe: (checkpoint: string, value: unknown) => void) {
  try {
    const { FormData: BakeFD, Blob: BakeBlob, File: BakeFile } = createBakeFilesEnv();
    const res = runFormHistory(BakeFD, BakeBlob, BakeFile, h);
    observe('steps', res.steps);
    observe('final', res.final);
  } catch (error) {
    observe('driverError', error instanceof Error ? { name: error.name, message: error.message } : String(error));
  }
}

const formKeyArb = fc.constantFrom('a', 'b', 'c', 'file', '', 'k\uD800');
const formStrArb = fc.constantFrom('', 'v1', 'v2', 'hello\nworld', 'v\uDC00');
const formFilenameArb: fc.Arbitrary<string | null> = fc.option(
  fc.constantFrom('upload.txt', 'renamed.bin', 'name-\uD800.txt', ''),
  { nil: null },
);

const formValArb: fc.Arbitrary<FormValSpec> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant<'str'>('str'),
      v: formStrArb,
      thirdArg: fc.option(fc.constantFrom('bad.txt', ''), { nil: null }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant<'blob'>('blob'),
      text: formStrArb,
      type: fc.constantFrom('', 'text/plain', 'Text/HTML'),
      filename: formFilenameArb,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant<'file'>('file'),
      text: formStrArb,
      name: fc.constantFrom('orig.txt', 'doc.json'),
      type: fc.constantFrom('', 'application/json'),
      lastModified: fc.constantFrom(0, 999, 1700000000000),
      filename: formFilenameArb,
    }),
  },
);

const formOpArb: fc.Arbitrary<FormOp> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ op: fc.constant<'append'>('append'), name: formKeyArb, val: formValArb }) },
  { weight: 3, arbitrary: fc.record({ op: fc.constant<'set'>('set'), name: formKeyArb, val: formValArb }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'delete'>('delete'), name: formKeyArb }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'get'>('get'), name: formKeyArb }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'getAll'>('getAll'), name: formKeyArb }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant<'has'>('has'), name: formKeyArb }) },
  {
    weight: 1,
    arbitrary: fc.record({
      op: fc.constant<'invalid'>('invalid'),
      kind: fc.constantFrom<FormInvalidKind>(
        'ctor-num',
        'ctor-null',
        'append-1-arg',
        'set-1-arg',
        'delete-0-arg',
        'get-0-arg',
        'getAll-0-arg',
        'has-0-arg',
        'forEach-0-arg',
      ),
    }),
  },
);

const formArbitrary: fc.Arbitrary<FormHistory> = fc.record({
  ops: fc.array(formOpArb, { minLength: 1, maxLength: 10 }),
});

const FORM_STATES = [
  'append-and-getall',
  'set-in-place-dedup',
  'blob-file-coercion',
  'delete-and-readd',
  'invalid-formdata-calls',
] as const;

function formReached(h: FormHistory, _trace: ReadonlyArray<Observation>, e: FormExpected): string[] {
  const out: string[] = [];
  if (e.steps.some((s) => !s.ok)) out.push('invalid-formdata-calls');
  if (e.final.entries.some(([, v]) => v.kind === 'file')) out.push('blob-file-coercion');

  const counts = new Map<string, number>();
  for (const [k] of e.final.entries) counts.set(k, (counts.get(k) ?? 0) + 1);
  if ([...counts.values()].some((c) => c >= 2)) out.push('append-and-getall');

  const deleted = new Set<string>();
  const appendedCounts = new Map<string, number>();
  let sawSetDedup = false;
  let sawDeleteReadd = false;
  for (let i = 0; i < h.ops.length; i++) {
    const op = h.ops[i]!;
    const st = e.steps[i];
    if (!st || !st.ok) continue;
    if (op.op === 'append') {
      if (deleted.has(op.name)) sawDeleteReadd = true;
      appendedCounts.set(op.name, (appendedCounts.get(op.name) ?? 0) + 1);
    } else if (op.op === 'set') {
      if (deleted.has(op.name)) sawDeleteReadd = true;
      if ((appendedCounts.get(op.name) ?? 0) >= 2) sawSetDedup = true;
      appendedCounts.set(op.name, 1);
    } else if (op.op === 'delete') {
      deleted.add(op.name);
      appendedCounts.delete(op.name);
    }
  }
  if (sawSetDedup) out.push('set-in-place-dedup');
  if (sawDeleteReadd) out.push('delete-and-readd');
  return out;
}

const formConstructed = [
  {
    name: 'multiple appends preserve insertion order for get and getAll',
    enters: ['append-and-getall'],
    build: (): FormHistory => ({
      ops: [
        { op: 'append', name: 'a', val: { kind: 'str', v: 'v1', thirdArg: null } },
        { op: 'append', name: 'b', val: { kind: 'str', v: 'v2', thirdArg: null } },
        { op: 'append', name: 'a', val: { kind: 'str', v: 'v2', thirdArg: null } },
        { op: 'get', name: 'a' },
        { op: 'getAll', name: 'a' },
        { op: 'has', name: 'a' },
      ],
    }),
  },
  {
    name: 'set replaces first occurrence in-place and removes later duplicates',
    enters: ['set-in-place-dedup'],
    build: (): FormHistory => ({
      ops: [
        { op: 'append', name: 'a', val: { kind: 'str', v: 'v1', thirdArg: null } },
        { op: 'append', name: 'b', val: { kind: 'str', v: 'v1', thirdArg: null } },
        { op: 'append', name: 'a', val: { kind: 'str', v: 'v2', thirdArg: null } },
        { op: 'set', name: 'a', val: { kind: 'str', v: 'hello\nworld', thirdArg: null } },
        { op: 'getAll', name: 'a' },
      ],
    }),
  },
  {
    name: 'Blob and File coercion with default and explicit filenames',
    enters: ['blob-file-coercion'],
    build: (): FormHistory => ({
      ops: [
        { op: 'append', name: 'file', val: { kind: 'blob', text: 'v1', type: 'Text/HTML', filename: null } },
        { op: 'append', name: 'file', val: { kind: 'blob', text: 'v2', type: 'text/plain', filename: 'upload.txt' } },
        {
          op: 'append',
          name: 'a',
          val: {
            kind: 'file',
            text: 'v1',
            name: 'orig.txt',
            type: 'application/json',
            lastModified: 999,
            filename: null,
          },
        },
        {
          op: 'append',
          name: 'b',
          val: {
            kind: 'file',
            text: 'v2',
            name: 'orig.txt',
            type: 'application/json',
            lastModified: 999,
            filename: 'renamed.bin',
          },
        },
        { op: 'getAll', name: 'file' },
      ],
    }),
  },
  {
    name: 'delete removes all entries for key and re-append adds at end',
    enters: ['delete-and-readd'],
    build: (): FormHistory => ({
      ops: [
        { op: 'append', name: 'a', val: { kind: 'str', v: 'v1', thirdArg: null } },
        { op: 'append', name: 'b', val: { kind: 'str', v: 'v1', thirdArg: null } },
        { op: 'delete', name: 'a' },
        { op: 'has', name: 'a' },
        { op: 'get', name: 'a' },
        { op: 'append', name: 'a', val: { kind: 'str', v: 'v2', thirdArg: null } },
      ],
    }),
  },
  {
    name: 'invalid FormData constructor and third-argument string append throw TypeError',
    enters: ['invalid-formdata-calls'],
    build: (): FormHistory => ({
      ops: [
        { op: 'invalid', kind: 'ctor-num' },
        { op: 'invalid', kind: 'ctor-null' },
        { op: 'append', name: 'a', val: { kind: 'str', v: 'v1', thirdArg: 'bad.txt' } },
        { op: 'invalid', kind: 'append-1-arg' },
        { op: 'invalid', kind: 'get-0-arg' },
        { op: 'invalid', kind: 'forEach-0-arg' },
      ],
    }),
  },
];

oracleProperty<FormHistory, FormExpected>({
  id: 'web-files-formdata-parity',
  owns: ['packages/core/src/web-files.js'],
  law: {
    statement:
      'For every sequence of FormData append, set, delete, get, getAll, has, iteration, Blob/File coercion, and invalid calls, BakeNative FormData matches Node native WHATWG FormData identically.',
    authority:
      'WHATWG XMLHttpRequest Standard §5 FormData (verified differentially against Node native globalThis.FormData).',
    limits:
      'HTMLFormElement constructor form is absent on native targets (non-undefined argument throws TypeError); default Blob->File coercion lastModified is checked for finiteness rather than exact wall-clock Date.now().',
  },
  histories: {
    arbitrary: formArbitrary,
    states: [...FORM_STATES],
    runs: 100,
    fixedSeeds: [20261210],
    constructed: formConstructed,
  },
  model: formModel,
  reached: formReached,
  driver: formDriver,
  check(_h, obs, e) {
    return (
      differs('driverError', 'web-files-formdata-parity', valueAt(obs, 'driverError'), undefined, 'driver threw') ??
      differs('steps', 'web-files-formdata-parity', valueAt(obs, 'steps'), e.steps) ??
      differs('final', 'web-files-formdata-parity', valueAt(obs, 'final'), e.final) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'set appends at end instead of replacing first entry in-place',
      law: 'web-files-formdata-parity',
      history: { constructed: 'set replaces first occurrence in-place and removes later duplicates' },
      corrupt: (trace) =>
        swap(trace, 'final', (f: FormExpected['final']) => ({
          ...f,
          entries: [...f.entries].reverse(),
          keys: [...f.keys].reverse(),
        })),
    },
    {
      name: 'append fails to coerce Blob to File named blob',
      law: 'web-files-formdata-parity',
      history: { constructed: 'Blob and File coercion with default and explicit filenames' },
      corrupt: (trace) =>
        swap(trace, 'final', (f: FormExpected['final']) => ({
          ...f,
          entries: f.entries.map(([k, v], i) =>
            i === 0 && v.kind === 'file' ? [k, { ...v, name: '', isFile: false }] : [k, v],
          ),
        })),
    },
    {
      name: 'swallows TypeError when passing filename third arg for string value',
      law: 'web-files-formdata-parity',
      history: { constructed: 'invalid FormData constructor and third-argument string append throw TypeError' },
      corrupt: (trace) =>
        swap(trace, 'steps', (steps: FormStepOutcome[]) =>
          steps.map((s, i) => (i === 2 ? { ok: true, value: null } : s)),
        ),
    },
  ],
});
