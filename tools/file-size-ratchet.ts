// Production source file-size gate (800-line cap + shrink-only ratchet):
// Pure validation logic separated from git/filesystem I/O so every edge case can be unit-tested in isolation.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const FILE_SIZE_RULE_ID = 'file-size-ratchet';
export const MAX_PROD_FILE_LINES = 800;
export const RATCHET_PATH = 'tools/file-size-ratchet.json';

export const FILE_SIZE_FIX =
  `Production source files under packages/, native/, tools/, and tests/e2e/support/ must stay at or below ${MAX_PROD_FILE_LINES} lines ` +
  '(split proactively around 500-600 lines). Extract cohesive pure logic (state transitions, parsing, layout/math, formatting, ' +
  'serialization) into standalone modules with explicit dependencies and focused unit tests, keeping host/view/CLI entrypoints thin. ' +
  `Do not slice monolithic code mechanically into tightly coupled chunks. ${RATCHET_PATH} is shrink-only: never add new files or raise ` +
  `an existing cap; lower caps when refactoring and remove an entry once the file is deleted or <= ${MAX_PROD_FILE_LINES} lines.`;

/** Production source roots guarded by the file-size gate. */
const TARGET_ROOT = /^(?:packages|native|tools|tests\/e2e\/support)\//;

/** Production source extensions guarded by the file-size gate (case-insensitive to block .TS/.CPP bypasses). */
const TARGET_EXT = /\.(?:ts|tsx|tsrx|mts|cts|js|jsx|mjs|cjs|swift|kt|rs|cpp|cc|cxx|c|h|hh|hpp|hxx)$/i;

/**
 * Vendored third-party trees and build output directories excluded from the file-size gate.
 * Anchored so hand-written production code under e.g. `packages/foo/src/dist/` or `src/target/` cannot bypass the cap.
 */
const VENDOR_OR_BUILD =
  /^(?:vendor\/|native\/rust\/vendor\/|packages\/cli\/vendor\/|native\/rust\/(?:crates\/[^/]+\/)?target\/|packages\/[^/]+\/dist\/|tools\/[^/]+\/dist\/)|(?:^|\/)(?:\.build|node_modules)\//;

/** TypeScript ambient/declaration files excluded from the file-size gate. */
const DECLARATION_FILE = /\.d\.(?:ts|mts|cts)$/i;

/**
 * Test and fixture paths excluded from the file-size gate.
 * Note: directory exclusions require a leading `/` so `tests/e2e/support/` is NOT excluded,
 * and `\.test\.[^/.]+$` / `\.spec\.[^/.]+$` require a single extension after `.test.`/`.spec.`
 * so names like `foo.test.prod.ts` or `api.spec.parser.ts` remain guarded.
 */
const TEST_OR_FIXTURE =
  /\/(?:test|tests|Tests|uikit-tests|fixtures|__tests__)\/|\.(?:test|spec)\.[^/.]+$|(?:^|\/)[^/]+Test\.kt$|(?:^|\/)[^/]+Tests\.swift$|(?:^|\/)(?:tests(?:_[^/]+)?|[^/]+_tests?)\.rs$/;

/**
 * Closed allowlist of machine-generated tracked source files under the target roots.
 * Each entry names its exact repo-relative path and generator. Using a closed allowlist (checked by
 * listEntriesWithoutFile) prevents bypassing the cap via fake comments or broad path patterns.
 */
export const GENERATED_SOURCE_FILES: ReadonlyMap<string, string> = new Map([
  ['packages/core/src/batch-wire.js', 'bake-abi-gen from native/rust/schema/batch.oschema'],
  ['packages/core/src/signal/schema.js', 'tools/signal-schema.ts from bake-core'],
  ['native/rust/crates/bake-host-android/src/natives.rs', 'tools/build-android-aar/natives.ts'],
  ['native/android/bakenative/src/main/kotlin/com/bakenative/BakeSignalSchema.kt', 'tools/signal-schema.ts'],
  ['native/android/bakenative/src/main/kotlin/com/bakenative/HeaderIcons.kt', 'tools/native-support.ts'],
  ['native/uikit/Sources/SwiftUI/SUIKind.swift', 'tools/native-support.ts'],
  ['native/uikit/Sources/BakeBuiltinModules.swift', 'tools/codegen/host-members.ts'],
  ['native/android/bakenative/src/main/kotlin/com/bakenative/BuiltinModules.kt', 'tools/codegen/host-members.ts'],
  ['packages/core/src/views/generated/VideoViewAndroid.h', 'bake native view gen from Video.native.ts'],
  ['packages/core/src/views/generated/VideoViewJSI.h', 'bake native view gen from Video.native.ts'],
  ['packages/core/src/views/generated/VideoViewSpec.kt', 'bake native view gen from Video.native.ts'],
  [
    'packages/core/src/views/generated/apple/VideoViewJSI/VideoViewJSIApple.cpp',
    'bake native view gen from Video.native.ts',
  ],
  [
    'packages/core/src/views/generated/apple/VideoViewJSI/include/VideoViewJSIApple.h',
    'bake native view gen from Video.native.ts',
  ],
  [
    'packages/core/src/views/generated/apple/VideoViewSpec/VideoViewInterop.swift',
    'bake native view gen from Video.native.ts',
  ],
  [
    'packages/core/src/views/generated/apple/VideoViewSpec/VideoViewSpec.swift',
    'bake native view gen from Video.native.ts',
  ],
  ['packages/core/src/views/generated/video_view_spec.rs', 'bake native view gen from Video.native.ts'],
]);

export interface RuleViolation {
  rule: string;
  line: number;
  column: number;
  match: string;
}

export interface FileRuleViolation extends RuleViolation {
  file: string;
}

export interface ParsedRatchet {
  entries: ReadonlyMap<string, number>;
  violations: RuleViolation[];
}

export interface FileSizeCheckOptions {
  ratchet?: ReadonlyMap<string, number>;
  generatedFiles?: ReadonlyMap<string, string>;
  maxLines?: number;
}

export type MergeBaseRatchetResult =
  | { status: 'ok'; entries: ReadonlyMap<string, number>; mergeBase: string }
  | { status: 'missing-in-base'; mergeBase: string }
  | { status: 'no-merge-base'; reason: string };

/** Normalize separators to forward slashes and strip leading `./` segments. */
export function normalizeRepoPath(file: string): string {
  let normalized = file.replaceAll('\\', '/');
  while (normalized.startsWith('./')) normalized = normalized.slice(2);
  return normalized;
}

/**
 * Count logical lines consistently across LF, CRLF, and bare CR, ignoring a single trailing newline.
 * Matches editor line counts and prevents bypassing the cap by stripping a trailing newline or mixing line endings.
 */
export function countLines(text: string): number {
  if (text.length === 0) return 0;
  const normalized = text.replace(/\r\n?/g, '\n');
  const parts = normalized.split('\n');
  return normalized.endsWith('\n') ? parts.length - 1 : parts.length;
}

/** Whether `file` is a production source file subject to the 800-line file-size gate. */
export function isProductionSourceForSizeGate(
  file: string,
  generatedFiles: ReadonlyMap<string, string> = GENERATED_SOURCE_FILES,
): boolean {
  const path = normalizeRepoPath(file);
  if (!TARGET_ROOT.test(path) || !TARGET_EXT.test(path)) return false;
  if (VENDOR_OR_BUILD.test(path)) return false;
  if (DECLARATION_FILE.test(path)) return false;
  if (TEST_OR_FIXTURE.test(path)) return false;
  if (generatedFiles.has(path)) return false;
  return true;
}

/** Extract top-level object keys in order (preserving duplicates) with their 1-based line numbers. */
function scanTopLevelObjectKeys(text: string): Array<{ key: string; line: number }> {
  const keys: Array<{ key: string; line: number }> = [];
  let i = 0;
  let line = 1;
  let depth = 0;
  const len = text.length;

  const advance = (ch: string) => {
    if (ch === '\n') line++;
  };

  while (i < len) {
    const ch = text[i];
    if (ch === '{' || ch === '[') {
      depth++;
      i++;
      continue;
    }
    if (ch === '}' || ch === ']') {
      depth--;
      i++;
      continue;
    }
    if (ch === '"') {
      const start = i;
      const startLine = line;
      i++;
      while (i < len) {
        const c = text[i];
        if (c === '\\') {
          if (i + 1 < len) advance(text[i + 1]);
          i += 2;
          continue;
        }
        if (c === '"') {
          i++;
          break;
        }
        advance(c);
        i++;
      }
      if (depth === 1) {
        let j = i;
        while (j < len && (text[j] === ' ' || text[j] === '\t' || text[j] === '\r' || text[j] === '\n')) j++;
        if (text[j] === ':') {
          try {
            keys.push({ key: JSON.parse(text.slice(start, i)), line: startLine });
          } catch {
            // Invalid JSON string; JSON.parse below will report the syntax error.
          }
        }
      }
      continue;
    }
    advance(ch);
    i++;
  }
  return keys;
}

/**
 * Parse and validate `tools/file-size-ratchet.json` contents.
 * Enforces valid plain object, no duplicate keys, canonical sorted repo-relative paths,
 * integer caps strictly greater than `maxLines`, and production-source eligibility.
 */
export function parseRatchetJson(
  text: string,
  options: { generatedFiles?: ReadonlyMap<string, string>; maxLines?: number } = {},
): ParsedRatchet {
  const generatedFiles = options.generatedFiles ?? GENERATED_SOURCE_FILES;
  const maxLines = options.maxLines ?? MAX_PROD_FILE_LINES;
  const entries = new Map<string, number>();
  const violations: RuleViolation[] = [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    violations.push({
      rule: FILE_SIZE_RULE_ID,
      line: 1,
      column: 1,
      match: `invalid JSON in ${RATCHET_PATH}: ${err instanceof Error ? err.message : String(err)}`,
    });
    return { entries, violations };
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    violations.push({
      rule: FILE_SIZE_RULE_ID,
      line: 1,
      column: 1,
      match: `${RATCHET_PATH} must be a JSON object mapping repo-relative paths to integer line caps`,
    });
    return { entries, violations };
  }

  const keyOccurrences = scanTopLevelObjectKeys(text);
  const keyLines = new Map<string, number>();
  for (const { key, line } of keyOccurrences) {
    if (keyLines.has(key)) {
      violations.push({
        rule: FILE_SIZE_RULE_ID,
        line,
        column: 1,
        match: `duplicate entry "${key}" in ${RATCHET_PATH}`,
      });
    } else {
      keyLines.set(key, line);
    }
  }

  let prevKey: string | null = null;
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    const line = keyLines.get(key) ?? 1;
    const canonical = normalizeRepoPath(key);
    const hasInvalidPathForm =
      key !== canonical ||
      key.startsWith('/') ||
      /(?:^|\/)\.\.?(?:\/|$)/.test(key) ||
      key.trim() !== key ||
      key.includes('//');

    if (hasInvalidPathForm) {
      violations.push({
        rule: FILE_SIZE_RULE_ID,
        line,
        column: 1,
        match: `entry "${key}" must be a canonical repo-relative path with forward slashes`,
      });
    } else if (!isProductionSourceForSizeGate(key, generatedFiles)) {
      violations.push({
        rule: FILE_SIZE_RULE_ID,
        line,
        column: 1,
        match: `entry "${key}" is not a guarded production source file and must not be listed in ${RATCHET_PATH}`,
      });
    }

    if (prevKey !== null && !(prevKey < key)) {
      violations.push({
        rule: FILE_SIZE_RULE_ID,
        line,
        column: 1,
        match: `entries in ${RATCHET_PATH} must be sorted in ascending ASCII order ("${key}" after "${prevKey}")`,
      });
    }
    prevKey = key;

    if (typeof value !== 'number' || !Number.isInteger(value) || value <= maxLines) {
      violations.push({
        rule: FILE_SIZE_RULE_ID,
        line,
        column: 1,
        match: `entry "${key}" has invalid cap ${JSON.stringify(value)}; must be an integer > ${maxLines}`,
      });
      continue;
    }

    entries.set(key, value);
  }

  return { entries, violations };
}

/**
 * Parse a historical base ratchet leniently for shrink-only monotonicity comparison.
 * Never drops the baseline when current eligibility rules (e.g. GENERATED_SOURCE_FILES or TEST_OR_FIXTURE)
 * have evolved relative to the base commit.
 */
export function parseBaseRatchetJson(text: string): ReadonlyMap<string, number> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const entries = new Map<string, number>();
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === 'number' && Number.isInteger(value) && value > 0) {
      entries.set(normalizeRepoPath(key), value);
    }
  }
  return entries;
}

/** Check one file's text against the 800-line cap and shrink-only ratchet. */
export function findFileSizeViolations(
  file: string,
  text: string,
  options: FileSizeCheckOptions = {},
): RuleViolation[] {
  const path = normalizeRepoPath(file);
  const generatedFiles = options.generatedFiles ?? GENERATED_SOURCE_FILES;
  const maxLines = options.maxLines ?? MAX_PROD_FILE_LINES;

  if (path === RATCHET_PATH) {
    return parseRatchetJson(text, { generatedFiles, maxLines }).violations;
  }

  if (!isProductionSourceForSizeGate(path, generatedFiles)) return [];

  const ratchet = options.ratchet ?? new Map<string, number>();
  const lines = countLines(text);
  const cap = ratchet.get(path);

  if (cap === undefined) {
    if (lines > maxLines) {
      return [
        {
          rule: FILE_SIZE_RULE_ID,
          line: maxLines + 1,
          column: 1,
          match: `${lines} lines exceeds the ${maxLines}-line limit; split cohesive pure logic into separate modules with unit tests`,
        },
      ];
    }
    return [];
  }

  if (lines > cap) {
    return [
      {
        rule: FILE_SIZE_RULE_ID,
        line: cap + 1,
        column: 1,
        match: `${lines} lines exceeds its shrink-only ratchet cap of ${cap} in ${RATCHET_PATH}; split responsibilities into separate modules instead of growing this file`,
      },
    ];
  }

  if (lines <= maxLines) {
    return [
      {
        rule: FILE_SIZE_RULE_ID,
        line: 1,
        column: 1,
        match: `${lines} lines is now <= ${maxLines}; remove this stale entry from ${RATCHET_PATH}`,
      },
    ];
  }

  return [];
}

/**
 * Detect shrink-only regressions against a base ratchet baseline:
 * - adding a new file to `tools/file-size-ratchet.json`, or
 * - raising an existing file's cap.
 */
export function findRatchetRegressions(
  baseRatchet: ReadonlyMap<string, number>,
  currentRatchet: ReadonlyMap<string, number>,
  options: { maxLines?: number; filterPaths?: ReadonlySet<string> } = {},
): FileRuleViolation[] {
  const maxLines = options.maxLines ?? MAX_PROD_FILE_LINES;
  const filter = options.filterPaths;
  const out: FileRuleViolation[] = [];

  for (const [path, cap] of currentRatchet) {
    if (filter && !filter.has(path)) continue;
    const baseCap = baseRatchet.get(path);
    if (baseCap === undefined) {
      out.push({
        file: RATCHET_PATH,
        rule: FILE_SIZE_RULE_ID,
        line: 1,
        column: 1,
        match: `added new entry "${path}" (${cap} lines); split the file to <= ${maxLines} lines instead of adding to ${RATCHET_PATH}`,
      });
    } else if (cap > baseCap) {
      out.push({
        file: RATCHET_PATH,
        rule: FILE_SIZE_RULE_ID,
        line: 1,
        column: 1,
        match: `raised ratchet cap for "${path}" from ${baseCap} to ${cap}; ${RATCHET_PATH} is shrink-only`,
      });
    }
  }

  return out;
}

/** Load and parse `tools/file-size-ratchet.json` from `root`. */
export function loadRatchet(root: string): ParsedRatchet {
  const text = readFileSync(join(root, RATCHET_PATH), 'utf8');
  return parseRatchetJson(text);
}

/**
 * Read the ratchet baseline from `merge-base(HEAD, baseRef)`.
 * Distinguishes between a missing merge-base (e.g. shallow clone or bad ref),
 * a commit predating `tools/file-size-ratchet.json` (`missing-in-base`), and a loaded baseline (`ok`).
 */
export function readRatchetAtMergeBase(root: string, baseRef = 'origin/main'): MergeBaseRatchetResult {
  if (!baseRef || baseRef.startsWith('-')) {
    return { status: 'no-merge-base', reason: `invalid git ref "${baseRef}"` };
  }
  let mb: string;
  try {
    mb = execFileSync('git', ['merge-base', 'HEAD', baseRef], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      status: 'no-merge-base',
      reason: `could not resolve merge-base with "${baseRef}" (${msg.split('\n')[0]})`,
    };
  }
  if (!mb) {
    return { status: 'no-merge-base', reason: `empty merge-base with "${baseRef}"` };
  }
  try {
    execFileSync('git', ['cat-file', '-e', `${mb}:${RATCHET_PATH}`], {
      cwd: root,
      stdio: ['ignore', 'ignore', 'ignore'],
    });
  } catch {
    return { status: 'missing-in-base', mergeBase: mb };
  }
  try {
    const raw = execFileSync('git', ['show', `${mb}:${RATCHET_PATH}`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 << 20,
    });
    const entries = parseBaseRatchetJson(raw);
    if (!entries) {
      return { status: 'no-merge-base', reason: `could not parse ${RATCHET_PATH} at merge-base ${mb.slice(0, 10)}` };
    }
    return { status: 'ok', entries, mergeBase: mb };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      status: 'no-merge-base',
      reason: `could not read ${RATCHET_PATH} at ${mb.slice(0, 10)} (${msg.split('\n')[0]})`,
    };
  }
}
