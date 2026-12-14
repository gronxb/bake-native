// Bounded in-memory content-hash caches for `bake dev` and `bake build`.
// Keeps repeated CSS lowering/linting, probe calls, and pure per-chunk static checks
// fast across rebuild rounds without risking stale results.
import { sha256 } from './native-chunks.ts';
import type { CssLintFinding } from './css-lower.ts';
import type { BuildFinding, CssSource } from './build-checks.ts';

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
  baseline: string;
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
  /** True when the chunk cannot participate in native-module binding/usage linking. */
  noNativeRefs: boolean;
}

export const chunkCheckCache = new BoundedCache<string, CachedChunkStaticCheck>(1024);

export function chunkCheckCacheKey(input: {
  code: string;
  mappings: string;
  fileName: string;
  root: string;
  target: string;
  renderer?: string;
  factory: boolean | 'cjs';
  intl: boolean;
  isRegistryChunk: boolean;
}): string {
  return sha256(
    [
      input.target,
      input.renderer ?? '',
      String(input.factory),
      input.intl ? '1' : '0',
      input.isRegistryChunk ? '1' : '0',
      input.root,
      input.fileName,
      sha256(input.code),
      sha256(input.mappings),
    ].join('\0'),
  );
}

/**
 * Extracts candidate CSS/Tailwind utility class tokens from source text.
 * Intentionally over-approximates (any non-whitespace token inside quoted/template text
 * or JSX attribute values) so incremental HMR never misses a newly added Tailwind class.
 */
export function extractClassTokens(source: string): Set<string> {
  const tokens = new Set<string>();
  const re = /(["'`])((?:\\.|(?!\1)[^\\])*)\1/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const body = m[2];
    if (!body || body.length > 4096) continue;
    for (const part of body.split(/\s+/)) {
      if (part && part.length <= 128 && /^[!@a-zA-Z0-9_.:/\[\]()%#,-]+$/.test(part)) {
        tokens.add(part);
      }
    }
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
