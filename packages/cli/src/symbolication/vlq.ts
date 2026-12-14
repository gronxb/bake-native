// Pure Source Map v3 VLQ encoding/decoding, shifting, path normalization, and Debug ID helpers.
// Zero external dependencies so `bake-native` stays lean and fully unit-testable in isolation.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { realpathOr } from '../build-checks.ts';

export interface SourceMapV3 {
  version: 3;
  file?: string;
  sourceRoot?: string;
  sources: string[];
  sourcesContent?: (string | null)[];
  names?: string[];
  mappings: string;
  /** ECMA-426 / TC39 / Sentry deterministic UUID v4 Debug ID matching the compiled bundle. */
  debugId?: string;
  /** Hermes bytecode function start offsets (`hermesc -output-source-map`), preserved through composition. */
  x_hermes_function_offsets?: Record<string, number[]>;
}

/**
 * One decoded Source Map v3 segment:
 * `[generatedColumn, sourceIndex, originalLine, originalColumn, nameIndex?]` (all 0-based).
 */
export type FullSegment =
  | [genCol: number, srcIdx: number, origLine: number, origCol: number]
  | [genCol: number, srcIdx: number, origLine: number, origCol: number, nameIdx: number];

const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64 = new Int16Array(128).fill(-1);
for (let i = 0; i < CHARS.length; i++) B64[CHARS.charCodeAt(i)] = i;

/** Encode one signed integer as Base64 VLQ. */
export function encodeVlq(value: number): string {
  let vlq = value < 0 ? (-value << 1) | 1 : value << 1;
  let out = '';
  do {
    let digit = vlq & 31;
    vlq >>>= 5;
    if (vlq > 0) digit |= 32;
    out += CHARS[digit];
  } while (vlq > 0);
  return out;
}

/** Decode Source Map v3 `mappings` into 0-based per-line segments, preserving optional `nameIndex`. */
export function decodeFullMappings(mappings: string): FullSegment[][] {
  if (!mappings) return [];
  const lines: FullSegment[][] = [];
  let src = 0;
  let origLine = 0;
  let origCol = 0;
  let nameIdx = 0;

  for (const lineText of mappings.split(';')) {
    const segs: FullSegment[] = [];
    if (lineText) {
      let genCol = 0;
      for (const seg of lineText.split(',')) {
        if (!seg) continue;
        const fields: number[] = [];
        let shift = 0;
        let value = 0;
        for (let i = 0; i < seg.length; i++) {
          const code = seg.charCodeAt(i);
          const digit = code < 128 ? B64[code] : -1;
          if (digit < 0) {
            throw new Error(`Invalid Base64 VLQ character ${JSON.stringify(seg[i])} in source map mappings`);
          }
          value += (digit & 31) << shift;
          if (digit & 32) {
            shift += 5;
          } else {
            fields.push(value & 1 ? -(value >>> 1) : value >>> 1);
            value = 0;
            shift = 0;
          }
        }
        if (fields.length === 0) continue;
        genCol += fields[0];
        if (fields.length >= 4) {
          src += fields[1];
          origLine += fields[2];
          origCol += fields[3];
          if (fields.length >= 5) {
            nameIdx += fields[4];
            segs.push([genCol, src, origLine, origCol, nameIdx]);
          } else {
            segs.push([genCol, src, origLine, origCol]);
          }
        }
      }
    }
    lines.push(segs);
  }
  return lines;
}

/** Encode per-line `FullSegment[][]` back into a canonical Source Map v3 `mappings` string. */
export function encodeFullMappings(lines: FullSegment[][]): string {
  let prevSrc = 0;
  let prevOrigLine = 0;
  let prevOrigCol = 0;
  let prevName = 0;
  const outLines: string[] = new Array(lines.length);

  for (let l = 0; l < lines.length; l++) {
    const segs = lines[l];
    if (!segs || segs.length === 0) {
      outLines[l] = '';
      continue;
    }
    let prevGenCol = 0;
    const outSegs: string[] = new Array(segs.length);
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      let chunk =
        encodeVlq(s[0] - prevGenCol) +
        encodeVlq(s[1] - prevSrc) +
        encodeVlq(s[2] - prevOrigLine) +
        encodeVlq(s[3] - prevOrigCol);
      prevGenCol = s[0];
      prevSrc = s[1];
      prevOrigLine = s[2];
      prevOrigCol = s[3];
      if (s.length === 5 && s[4] !== undefined) {
        chunk += encodeVlq(s[4] - prevName);
        prevName = s[4];
      }
      outSegs[i] = chunk;
    }
    outLines[l] = outSegs.join(',');
  }
  return outLines.join(';');
}

/**
 * Binary-search the greatest-lower-bound segment at `(line0, col0)` (both 0-based).
 * When `allowPreviousLineFallback` is true and the exact line has no preceding segment,
 * falls back to the nearest earlier mapped line (up to `maxLineBack`).
 */
export function lookupSegment(
  decoded: FullSegment[][],
  line0: number,
  col0: number,
  options: { allowFirstOnLine?: boolean; allowPreviousLineFallback?: boolean; maxLineBack?: number } = {},
): FullSegment | null {
  if (line0 < 0 || line0 >= decoded.length) return null;
  const targetCol = Math.max(0, col0);
  const segs = decoded[line0];
  if (segs && segs.length > 0) {
    let lo = 0;
    let hi = segs.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (segs[mid][0] <= targetCol) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (best >= 0) return segs[best];
    if (options.allowFirstOnLine) return segs[0];
  }
  if (options.allowPreviousLineFallback) {
    const limit = Math.max(0, line0 - (options.maxLineBack ?? 50));
    for (let l = line0 - 1; l >= limit; l--) {
      const prev = decoded[l];
      if (prev && prev.length > 0) return prev[prev.length - 1];
    }
  }
  return null;
}

/**
 * Shift a source map when wrapper code is prepended to a chunk:
 * - `lineShift` empty lines are inserted before line 0 (e.g. `intlBootstrap` prefix).
 * - `firstLineColShift` columns are added to segments on original line 0 (e.g. CJS wrapper header).
 */
export function shiftSourceMap(map: SourceMapV3, lineShift: number, firstLineColShift: number): SourceMapV3 {
  if (lineShift <= 0 && firstLineColShift <= 0) return map;
  const decoded = decodeFullMappings(map.mappings);
  if (firstLineColShift > 0 && decoded.length > 0 && decoded[0].length > 0) {
    decoded[0] = decoded[0].map((seg) =>
      seg.length === 5
        ? [seg[0] + firstLineColShift, seg[1], seg[2], seg[3], seg[4]]
        : [seg[0] + firstLineColShift, seg[1], seg[2], seg[3]],
    );
  }
  const shifted: FullSegment[][] =
    lineShift > 0 ? [...Array.from({ length: lineShift }, () => [] as FullSegment[]), ...decoded] : decoded;
  return {
    ...map,
    mappings: encodeFullMappings(shifted),
  };
}

/**
 * Normalize `sources` to clean project-relative POSIX paths and optionally fill missing
 * `sourcesContent` entries from files strictly inside `root`.
 */
export function normalizeSourceMap(
  map: SourceMapV3,
  options: {
    root: string;
    mapDir: string;
    file?: string;
    includeSourcesContent?: boolean;
  },
): SourceMapV3 {
  const canonicalRoot = realpathOr(options.root);
  const includeContent = options.includeSourcesContent !== false;
  const existingContent = Array.isArray(map.sourcesContent) ? map.sourcesContent : [];
  const sources: string[] = [];
  const sourcesContent: (string | null)[] = [];

  const sourceRoot = typeof map.sourceRoot === 'string' ? map.sourceRoot : '';
  for (let i = 0; i < (map.sources?.length ?? 0); i++) {
    const raw = map.sources[i] ?? '';
    const withRoot =
      sourceRoot && raw && !isAbsolute(raw) && !raw.startsWith('\0') && !raw.startsWith('virtual:')
        ? `${sourceRoot.replace(/\/+$/, '')}/${raw.replace(/^\/+/, '')}`
        : raw;
    const cleaned = withRoot.split('?')[0];
    let normalized = cleaned.replaceAll('\\', '/');
    let absPath: string | null = null;

    if (cleaned && !cleaned.startsWith('\0') && !cleaned.startsWith('virtual:')) {
      const candidate = isAbsolute(cleaned) ? cleaned : resolve(options.mapDir, cleaned);
      const canonicalCandidate = realpathOr(candidate);
      const rel = relative(canonicalRoot, canonicalCandidate);
      if (rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
        normalized = rel.replaceAll('\\', '/');
        absPath = canonicalCandidate;
      } else if (existsSync(canonicalCandidate)) {
        // Keep a clean relative path if outside root (e.g. monorepo workspace packages) without leaking home dir.
        const relAny = relative(canonicalRoot, canonicalCandidate).replaceAll('\\', '/');
        normalized = relAny.startsWith('..') ? relAny : normalized;
      }
    }

    sources.push(normalized);
    if (includeContent) {
      const fromMap = existingContent[i];
      if (typeof fromMap === 'string') {
        sourcesContent.push(fromMap);
      } else if (absPath && existsSync(absPath)) {
        try {
          sourcesContent.push(readFileSync(absPath, 'utf8'));
        } catch {
          sourcesContent.push(null);
        }
      } else {
        sourcesContent.push(null);
      }
    }
  }

  return {
    version: 3,
    ...(options.file ? { file: options.file } : map.file ? { file: map.file } : {}),
    sources,
    ...(includeContent ? { sourcesContent } : {}),
    names: Array.isArray(map.names) ? [...map.names] : [],
    mappings: map.mappings ?? '',
    ...(map.debugId ? { debugId: map.debugId } : {}),
    ...(map.x_hermes_function_offsets ? { x_hermes_function_offsets: map.x_hermes_function_offsets } : {}),
  };
}

/**
 * Derive a deterministic RFC 4122 UUID v4-formatted Debug ID from a content seed.
 * Identical builds always yield the exact same Debug ID so builds remain byte-reproducible.
 */
export function deterministicDebugId(seed: string): string {
  const bytes = createHash('sha256').update(seed).digest().subarray(0, 16);
  // Set version 4 (0100) and RFC 4122 variant (10xx).
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Standard TC39 / Sentry Debug ID runtime registration + trailing comment.
 * Appended AFTER user code so it introduces zero line/column shift in stack frames.
 */
export function debugIdFooter(debugId: string): string {
  return (
    `;(function(){try{var e=new Error().stack;if(e){var d=globalThis._debugIds||(globalThis._debugIds={});d[e]=${JSON.stringify(debugId)};}}catch(_){}})();\n` +
    `//# debugId=${debugId}\n`
  );
}
