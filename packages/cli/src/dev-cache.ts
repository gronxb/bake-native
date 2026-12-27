// Bounded in-memory content-hash caches for `bake dev` and `bake build`.
// Keeps repeated CSS lowering/linting, probe calls, and pure per-chunk static checks
// fast across rebuild rounds without risking stale results.
import { sha256 } from './native-chunks.ts';
import type { CssLintFinding } from '@bake-native/compiler';
import type { BuildFinding, CssSource, IntlUse } from './build-checks.ts';

/** Small bounded Map cache with LRU promotion on get(). */
export class BoundedCache<K, V> {
  readonly #map = new Map<K, V>();
  readonly #max: number;

  constructor(max = 512) {
    this.#max = Math.max(1, max);
  }

  get size(): number {
    return this.#map.size;
  }

  has(key: K): boolean {
    return this.#map.has(key);
  }

  get(key: K): V | undefined {
    if (!this.#map.has(key)) return undefined;
    const value = this.#map.get(key)!;
    this.#map.delete(key);
    this.#map.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    if (this.#map.has(key)) this.#map.delete(key);
    this.#map.set(key, value);
    if (this.#map.size > this.#max) {
      const oldest = this.#map.keys().next().value;
      if (oldest !== undefined) this.#map.delete(oldest);
    }
  }

  clear(): void {
    this.#map.clear();
  }
}

export interface CachedCssLowering {
  css: string;
  lowered: boolean;
  layers?: boolean;
  findings: CssLintFinding[];
  dropped?: { entry: string; text: string }[];
}

export const cssLoweringCache = new BoundedCache<string, CachedCssLowering>(64);
export const cssLintCache = new BoundedCache<string, any[]>(128);
export const cssProbeCache = new BoundedCache<string, boolean>(4096);

export function cssLoweringCacheKey(input: {
  marked: string;
  /** CSS outside the stylesheet that sets variables it may use. */
  variables?: CssSource[];
  baseline: string[];
  webOnly?: string[];
  target: string;
  androidMinSdk?: number;
}): string {
  return sha256(
    JSON.stringify([
      input.target,
      input.androidMinSdk ?? null,
      input.baseline,
      input.webOnly ?? [],
      sha256(input.marked),
      input.variables ?? [],
    ]),
  );
}

/**
 * Memoizes individual `@supports` / selector probe answers per target so repeated
 * `lowerCss` runs only invoke `bake-css-lint` for unseen CSS probe lines.
 */
export function cachedProbeLines(
  targetKey: string,
  lines: string[],
  lint: (css: string) => CssLintFinding[],
): boolean[] {
  if (!lines.length) return [];
  const results = new Array<boolean>(lines.length);
  const misses: { idx: number; line: string; key: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const key = `${targetKey}\0${line}`;
    const cached = cssProbeCache.get(key);
    if (cached !== undefined) {
      results[i] = cached;
    } else {
      misses.push({ idx: i, line, key });
    }
  }
  if (misses.length) {
    const bad = new Set(lint(misses.map((m) => m.line).join('\n')).map((f) => f.line));
    for (let j = 0; j < misses.length; j++) {
      const ok = !bad.has(j + 1);
      cssProbeCache.set(misses[j].key, ok);
      results[misses[j].idx] = ok;
    }
  }
  return results;
}

export interface CachedChunkStaticCheck {
  errors: BuildFinding[];
  warnings: string[];
  events: string[];
  views: string[];
  swiftUses: any[];
  styles: CssSource[];
  intlErrors: BuildFinding[];
  intlUses: IntlUse[];
  /** True when the chunk cannot participate in native-module binding/usage linking. */
  noNativeRefs: boolean;
}

export const chunkCheckCache = new BoundedCache<string, CachedChunkStaticCheck>(1024);

export function chunkCheckCacheKey(input: {
  code: string;
  mappings: string;
  sources?: readonly string[];
  fileName: string;
  root: string;
  target: string;
  renderer?: string;
  factory: boolean | 'cjs';
  /** `intl` of bake.config.ts. */
  intl?: readonly string[];
  isRegistryChunk: boolean;
}): string {
  return sha256(
    [
      input.target,
      input.renderer ?? '',
      String(input.factory),
      (input.intl ?? []).join(),
      input.isRegistryChunk ? '1' : '0',
      input.root,
      input.fileName,
      (input.sources ?? []).join('\u0001'),
      sha256(input.code),
      sha256(input.mappings),
    ].join('\0'),
  );
}

const TAILWIND_TOKEN_RE = /^[!@*a-zA-Z0-9_.:/\[\]()%#,&>*+~=-]+$/;

function addCandidateTokens(body: string, tokens: Set<string>): void {
  const len = body.length;
  let i = 0;
  while (i < len) {
    let bracketDepth = 0;
    const start = i;
    while (i < len) {
      const ch = body.charCodeAt(i);
      if (ch === 91 /* [ */) {
        bracketDepth++;
        i++;
        continue;
      }
      if (ch === 93 /* ] */ && bracketDepth > 0) {
        bracketDepth--;
        i++;
        continue;
      }
      // Outside `[...]`, split on whitespace, nested quotes, template/ternary punctuation.
      if (
        bracketDepth === 0 &&
        (ch <= 32 ||
          ch === 34 /* " */ ||
          ch === 39 /* ' */ ||
          ch === 96 /* ` */ ||
          ch === 123 /* { */ ||
          ch === 125 /* } */ ||
          ch === 59 /* ; */ ||
          ch === 44 /* , */ ||
          ch === 63) /* ? */
      ) {
        break;
      }
      i++;
    }
    if (i > start) {
      let tok = body.slice(start, i);
      while (tok.length > 1 && tok.startsWith('(') && !tok.includes('[')) tok = tok.slice(1);
      while (tok.length > 1 && tok.endsWith(')') && !tok.includes('(')) tok = tok.slice(0, -1);
      if (tok.length >= 1 && tok.length <= 128 && TAILWIND_TOKEN_RE.test(tok)) {
        tokens.add(tok);
      }
    }
    i++;
  }
}

/**
 * Extracts candidate CSS/Tailwind utility class tokens from quoted strings and template literals.
 * Skips line/block comments and ignores apostrophes inside prose/JSX contractions (`It's`),
 * splits nested template expressions (`${ok ? "bg-emerald-500" : "bg-rose-500"}`), and preserves
 * Tailwind v4 variant & arbitrary syntax (`data-[state=open]:...`, `[&>svg]:size-4`, `*:p-2`, `w-[calc(50%+1rem)]`).
 */
export function extractClassTokens(source: string): Set<string> {
  const tokens = new Set<string>();
  const len = source.length;
  let i = 0;
  while (i < len) {
    const ch = source.charCodeAt(i);
    // Skip `//` line comments and `/* ... */` block comments.
    if (ch === 47 /* / */ && i + 1 < len) {
      const next = source.charCodeAt(i + 1);
      if (next === 47 /* / */) {
        const nl = source.indexOf('\n', i + 2);
        i = nl < 0 ? len : nl + 1;
        continue;
      }
      if (next === 42 /* * */) {
        const end = source.indexOf('*/', i + 2);
        i = end < 0 ? len : end + 2;
        continue;
      }
    }
    if (ch === 34 /* " */ || ch === 39 /* ' */ || ch === 96 /* ` */) {
      // Ignore apostrophes inside contractions (`It's`, `user's`, `2000's`) in JSX text so quotes never desync.
      if (ch === 39 && i > 0) {
        const prev = source.charCodeAt(i - 1);
        const isWord =
          (prev >= 48 && prev <= 57) || (prev >= 65 && prev <= 90) || (prev >= 97 && prev <= 122) || prev === 95;
        if (isWord) {
          i++;
          continue;
        }
      }
      const quote = ch;
      const start = i + 1;
      i++;
      while (i < len) {
        const c = source.charCodeAt(i);
        if (c === 92 /* \ */) {
          i += 2;
          continue;
        }
        // In single/double-quoted strings, an unescaped newline terminates a runaway quote (e.g. prose apostrophe).
        if (quote !== 96 && (c === 10 || c === 13)) break;
        if (c === quote) break;
        i++;
      }
      if (i < len && source.charCodeAt(i) === quote) {
        const body = source.slice(start, i);
        if (body.length > 0 && body.length <= 4096) {
          addCandidateTokens(body, tokens);
        }
      }
      i++;
      continue;
    }
    i++;
  }
  return tokens;
}

/** Returns true if `next` contains any candidate token not present in `seen`. */
export function hasNewClassToken(next: Iterable<string>, seen: ReadonlySet<string>): boolean {
  for (const token of next) {
    if (!seen.has(token)) return true;
  }
  return false;
}

export function clearDevCaches(): void {
  cssLoweringCache.clear();
  cssLintCache.clear();
  cssProbeCache.clear();
  chunkCheckCache.clear();
}
