import { parsePrefixedUrlParams } from './params-model.ts';

export const MAX_DECOMPRESSED_BAKED_BYTES = 16 * 1024 * 1024; // 16 MiB zip-bomb guard
export const SHARE_URL_WARN_CHARS = 32_000;
export const MAX_HISTORY_URL_CHARS = 200_000;

export interface StudioShareViewState {
  preset?: string;
  width?: number;
  height?: number;
  darkMode?: boolean;
  rtl?: boolean;
  useSafeArea?: boolean;
  wireframe?: boolean;
  params?: Record<string, string>;
}

export type ParsedStudioSource =
  | { kind: 'baked'; encoded: string; fileName: string; from: 'hash' | 'search' }
  | { kind: 'sample'; sampleId: string; from: 'hash' | 'search' }
  | { kind: 'default' };

export interface ParsedStudioLocation {
  source: ParsedStudioSource;
  view: StudioShareViewState;
}

export interface BuildShareUrlInput {
  baseUrl: string;
  sampleId?: string | null;
  encodedBaked?: string | null;
  fileName?: string;
  view?: StudioShareViewState;
}

export interface BuiltShareUrl {
  url: string;
  length: number;
  isLong: boolean;
  exceedsHistoryLimit: boolean;
}

const BASE64_CHUNK_SIZE = 0x8000;

export function bytesToBase64Url(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  const chunks: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + BASE64_CHUNK_SIZE, bytes.byteLength));
    let bin = '';
    for (let j = 0; j < slice.length; j += 1) {
      bin += String.fromCharCode(slice[j]!);
    }
    chunks.push(bin);
  }
  return btoa(chunks.join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array {
  const cleaned = input.replace(/\s+/g, '');
  if (!cleaned) return new Uint8Array(0);
  if (!/^[A-Za-z0-9\-_+=]+$/.test(cleaned)) {
    throw new Error('Invalid base64url characters in baked URL parameter');
  }
  const normalized = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new Error('Malformed base64url payload in baked URL parameter');
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function readStreamBytes(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new Error(`Decoded .baked payload exceeds ${Math.round(maxBytes / (1024 * 1024))} MB limit`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream !== 'function') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(bytes);
    const writePromise = writer.write(copy).then(() => writer.close());
    const readPromise = readStreamBytes(cs.readable, Math.max(MAX_DECOMPRESSED_BAKED_BYTES, bytes.byteLength + 1024));
    const [, compressed] = await Promise.all([writePromise, readPromise]);
    return compressed;
  } catch {
    return null;
  }
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('This browser does not support DecompressionStream("deflate-raw") for shared .baked links');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(bytes);
  const writePromise = writer.write(copy).then(() => writer.close());
  const readPromise = readStreamBytes(ds.readable, MAX_DECOMPRESSED_BAKED_BYTES);
  const [, decompressed] = await Promise.all([writePromise, readPromise]);
  return decompressed;
}

export async function encodeBakedBytes(bytes: Uint8Array): Promise<string> {
  const compressed = await deflateRaw(bytes);
  if (compressed && compressed.byteLength < bytes.byteLength) {
    return `z.${bytesToBase64Url(compressed)}`;
  }
  return `r.${bytesToBase64Url(bytes)}`;
}

export async function decodeBakedBytes(encoded: string): Promise<Uint8Array> {
  const trimmed = encoded.trim();
  if (!trimmed) {
    throw new Error('Empty baked payload in URL');
  }
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx !== -1) {
    const prefix = trimmed.slice(0, dotIdx);
    const body = trimmed.slice(dotIdx + 1);
    if (prefix === 'z') {
      const rawCompressed = base64UrlToBytes(body);
      try {
        return await inflateRaw(rawCompressed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Could not decompress shared .baked link: ${msg}`);
      }
    }
    if (prefix === 'r') {
      return base64UrlToBytes(body);
    }
    throw new Error(`Unsupported shared .baked encoding "${prefix}"`);
  }
  // Allow bare base64url payloads for manually constructed ?baked=... links
  return base64UrlToBytes(trimmed);
}

function parseBoolParam(raw: string | null): boolean | undefined {
  if (raw === null) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === '1' || v === 'true') return true;
  if (v === '0' || v === 'false') return false;
  return undefined;
}

function parseDimensionParam(raw: string | null): number | undefined {
  if (raw === null) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.max(240, Math.min(1920, Math.round(n)));
}

function parseParamsJson(raw: string | null): Record<string, string> | undefined {
  if (!raw) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v !== '') {
        out[k] = v;
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  } catch {
    return undefined;
  }
}

export function sanitizeShareFileName(raw: string | null | undefined): string {
  if (!raw) return 'shared.baked';
  const base = raw.split(/[\\/]/).pop()?.trim() ?? '';
  if (!base) return 'shared.baked';
  return base.slice(0, 120);
}

export function filterNonEmptyParams(params?: Record<string, string>): Record<string, string> {
  if (!params) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v !== '') out[k] = v;
  }
  return out;
}

export function parseStudioLocation(search: string, hash: string): ParsedStudioLocation {
  const searchParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);

  const get = (key: string): string | null => hashParams.get(key) ?? searchParams.get(key);

  const hashBaked = hashParams.get('baked');
  const searchBaked = searchParams.get('baked');
  const hashSample = hashParams.get('sample');
  const searchSample = searchParams.get('sample');

  let source: ParsedStudioSource;
  if (hashBaked) {
    source = {
      kind: 'baked',
      encoded: hashBaked,
      fileName: sanitizeShareFileName(get('name')),
      from: 'hash',
    };
  } else if (searchBaked) {
    source = {
      kind: 'baked',
      encoded: searchBaked,
      fileName: sanitizeShareFileName(get('name')),
      from: 'search',
    };
  } else if (hashSample) {
    source = { kind: 'sample', sampleId: hashSample, from: 'hash' };
  } else if (searchSample) {
    source = { kind: 'sample', sampleId: searchSample, from: 'search' };
  } else {
    source = { kind: 'default' };
  }

  const preset = get('preset')?.trim() || undefined;
  const width = parseDimensionParam(get('w'));
  const height = parseDimensionParam(get('h'));
  const darkMode = parseBoolParam(get('dark'));
  const rtl = parseBoolParam(get('rtl'));
  const useSafeArea = parseBoolParam(get('safe'));
  const wireframe = parseBoolParam(get('bounds'));
  const jsonParams = parseParamsJson(get('params'));
  const prefixedSearch = parsePrefixedUrlParams(searchParams);
  const prefixedHash = parsePrefixedUrlParams(hashParams);
  const mergedParams = { ...prefixedSearch, ...prefixedHash, ...(jsonParams ?? {}) };
  const params = Object.keys(mergedParams).length > 0 ? mergedParams : undefined;

  return {
    source,
    view: {
      ...(preset ? { preset } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(darkMode !== undefined ? { darkMode } : {}),
      ...(rtl !== undefined ? { rtl } : {}),
      ...(useSafeArea !== undefined ? { useSafeArea } : {}),
      ...(wireframe !== undefined ? { wireframe } : {}),
      ...(params ? { params } : {}),
    },
  };
}

function appendViewParams(target: URLSearchParams, view?: StudioShareViewState, includeRefPreset = false) {
  if (!view) return;
  if (view.preset && (view.preset !== 'ref' || includeRefPreset)) {
    target.set('preset', view.preset);
  }
  if (view.preset === 'custom') {
    if (view.width !== undefined) target.set('w', String(Math.round(view.width)));
    if (view.height !== undefined) target.set('h', String(Math.round(view.height)));
  }
  if (view.darkMode !== undefined) {
    target.set('dark', view.darkMode ? '1' : '0');
  }
  if (view.rtl) {
    target.set('rtl', '1');
  }
  if (view.useSafeArea === false) {
    target.set('safe', '0');
  }
  if (view.wireframe) {
    target.set('bounds', '1');
  }
  const nonEmptyParams = filterNonEmptyParams(view.params);
  if (Object.keys(nonEmptyParams).length > 0) {
    target.set('params', JSON.stringify(nonEmptyParams));
  }
}

export function buildStudioShareUrl(input: BuildShareUrlInput): BuiltShareUrl {
  const cleanBase = input.baseUrl.split('#')[0]!.split('?')[0]!;
  let url = cleanBase;

  if (input.encodedBaked) {
    const hashParams = new URLSearchParams();
    if (input.fileName) {
      hashParams.set('name', sanitizeShareFileName(input.fileName));
    }
    appendViewParams(hashParams, input.view, false);
    // Put the large binary payload last so human-readable metadata stays at the front of the URL
    hashParams.set('baked', input.encodedBaked);
    url = `${cleanBase}#${hashParams.toString()}`;
  } else if (input.sampleId) {
    const searchParams = new URLSearchParams();
    searchParams.set('sample', input.sampleId);
    appendViewParams(searchParams, input.view, true);
    url = `${cleanBase}?${searchParams.toString()}`;
  }

  return {
    url,
    length: url.length,
    isLong: url.length > SHARE_URL_WARN_CHARS,
    exceedsHistoryLimit: url.length > MAX_HISTORY_URL_CHARS,
  };
}
