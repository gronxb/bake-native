// Source-map symbolication and structured error payload builder for `bake dev`.
//
// Resolves stack traces from Hermes (full app.js, incremental patch.js / hmr-<seq>.hbc,
// and optional hermesc `.hbc.map` bytecode offsets) as well as V8/Chrome/Safari web frames
// back to original app sources (.tsx, .tsrx, .ts, .js) with surrounding code frames.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { type SourcePos, realpathOr, sourcePosition } from './build-checks.ts';
import { decodeMappings, lineStartsOf, originalPosition, type DecodedSegment } from '@bake-native/compiler';
import { DEV_FACTORY_HEAD } from './native-chunks.ts';
import { highlightCodeLines, type SyntaxToken } from './devtools/syntax-highlight.ts';

export type DevErrorKind = 'build' | 'hmr' | 'runtime' | 'unhandledRejection';

export type DevErrorCategory = 'syntax' | 'failClosed' | 'build' | 'hmr' | 'runtime' | 'unhandledRejection';

export interface DevDiagnosticItem {
  category: DevErrorCategory;
  ruleId?: string;
  title: string;
  message: string;
  hint?: string;
  file?: string;
  line?: number;
  column?: number;
  codeFrame: CodeFrame | null;
}

export interface RawStackFrame {
  functionName: string;
  file: string;
  line: number;
  column: number;
  isBytecodeAddress?: boolean;
  raw: string;
}

export interface CodeFrameLine {
  line: number;
  text: string;
  highlight: boolean;
  tokens?: SyntaxToken[];
}

export interface CodeFrame {
  file: string;
  line: number;
  column: number;
  lines: CodeFrameLine[];
}

export interface SymbolicatedFrame {
  functionName: string;
  file: string;
  line: number;
  column: number;
  generatedFile?: string;
  generatedLine?: number;
  generatedColumn?: number;
  isApp: boolean;
  symbolicated: boolean;
}

export interface DevErrorPayload {
  kind: DevErrorKind;
  /** Semantic category for diagnostic presentation (`syntax`, `failClosed`, `build`, `hmr`, `runtime`, `unhandledRejection`). */
  category?: DevErrorCategory;
  /** Compiler or fail-closed rule identifier when supplied by the error source (e.g. `PARSE_ERROR`, `global-document`). */
  ruleId?: string;
  /** Optional guidance text extracted strictly from parser `help`/`hint` or fail-closed `Instead:` messages. */
  hint?: string;
  title: string;
  message: string;
  target: string;
  build?: number;
  timestamp: number;
  frames: SymbolicatedFrame[];
  codeFrame: CodeFrame | null;
  /** Multiple diagnostics from a single build round for index-rail / tab navigation. */
  items?: DevDiagnosticItem[];
  rawStack?: string;
  modules?: string[];
  /** Ready-to-paste Markdown diagnostic prompt for coding agents. */
  agentPrompt?: string;
}

export interface HermesSourceMap {
  version: number;
  sources: string[];
  mappings: string;
  x_hermes_function_offsets?: Record<string, number[]>;
}

export interface DevModulePlacement {
  id: string;
  chunk: any;
  code: string;
  line: number;
}

export interface RawErrorInput {
  kind: DevErrorKind;
  name?: string;
  message: string;
  stack?: string;
  target: string;
  build?: number;
  modules?: string[];
  file?: string;
  line?: number;
  column?: number;
}

export type SourceReader = (absPath: string) => string | null;

export type WebFrameResolver = (
  urlPath: string,
  line: number,
  column: number,
) => Promise<SourcePos | null> | SourcePos | null;

const NON_APP_PATTERN = /(^|\/)(node_modules|\.bake|@vite|@react-refresh|@id|packages\/(?:core|octane|react))\//;
const INTERNAL_FILE_NAMES = new Set([
  'app.js',
  'app.hbc',
  'patch.js',
  'patch.hbc',
  'hmr-runtime.js',
  'dev-overlay.js',
  'dev-bridge.js',
  'bake_bootstrap.js',
  'native',
  '[native code]',
  '<anonymous>',
]);

const FACTORY_HEAD_LINES = DEV_FACTORY_HEAD.split('\n').length - 1;

export function isAppSourceFile(file: string): boolean {
  if (!file) return false;
  const normalized = file.replaceAll('\\', '/');
  if (INTERNAL_FILE_NAMES.has(normalized) || /^hmr-\d+\.(?:hbc|js)$/.test(normalized)) return false;
  if (normalized.startsWith('~') || normalized.startsWith('\0')) return false;
  return !NON_APP_PATTERN.test(normalized);
}

/**
 * Parse Hermes, V8/Chrome, or JSC/Safari/Firefox stack traces into structured frames.
 * Handles:
 *   - `at fn (app.js:12:34)` / `at app.js:12:34`
 *   - `at fn (address at app.js:1:420)` / `at address at app.js:1:420`
 *   - `at async fn (http://localhost:5180/src/App.tsx?t=123:10:5)`
 *   - `fn@http://localhost:5180/src/App.tsx:10:5`
 */
export function parseStackTrace(stack: unknown): RawStackFrame[] {
  if (typeof stack !== 'string' || !stack.trim()) return [];
  const frames: RawStackFrame[] = [];
  for (const rawLine of stack.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    // 1. Hermes bytecode offset format: `at fn (address at file:line:col)` or `at address at file:line:col`
    const hermesAddr = /^at\s+(?:(.+?)\s+\()?address at\s+(.+?):(\d+):(\d+)\)?$/.exec(line);
    if (hermesAddr) {
      frames.push({
        functionName: cleanFnName(hermesAddr[1]),
        file: cleanFrameUrl(hermesAddr[2]),
        line: Number(hermesAddr[3]),
        column: Number(hermesAddr[4]),
        isBytecodeAddress: true,
        raw: line,
      });
      continue;
    }

    // 2. Standard V8 / Hermes with parens: `at [async ]fn (file:line:col)`
    const v8Paren = /^at\s+(?:async\s+)?(.+?)\s+\((.+?):(\d+):(\d+)\)$/.exec(line);
    if (v8Paren) {
      frames.push({
        functionName: cleanFnName(v8Paren[1]),
        file: cleanFrameUrl(v8Paren[2]),
        line: Number(v8Paren[3]),
        column: Number(v8Paren[4]),
        raw: line,
      });
      continue;
    }

    // 3. Standard V8 / Hermes without parens: `at [async ]file:line:col`
    const v8Bare = /^at\s+(?:async\s+)?(.+?):(\d+):(\d+)$/.exec(line);
    if (v8Bare) {
      frames.push({
        functionName: '<anonymous>',
        file: cleanFrameUrl(v8Bare[1]),
        line: Number(v8Bare[2]),
        column: Number(v8Bare[3]),
        raw: line,
      });
      continue;
    }

    // 4. JSC / Safari / Firefox: `fn@file:line:col`
    const jsc = /^([^@\s]*)@(.+?):(\d+):(\d+)$/.exec(line);
    if (jsc) {
      frames.push({
        functionName: cleanFnName(jsc[1]),
        file: cleanFrameUrl(jsc[2]),
        line: Number(jsc[3]),
        column: Number(jsc[4]),
        raw: line,
      });
    }
  }
  return frames;
}

function cleanFnName(name?: string): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed || trimmed === 'anonymous') return '<anonymous>';
  return trimmed;
}

function cleanFrameUrl(raw: string): string {
  let file = raw.trim();
  // Strip cache-busting query strings (`?t=1234&v=abc`) while preserving scheme/path.
  const q = file.indexOf('?');
  if (q >= 0) file = file.slice(0, q);
  return file;
}

/** Normalize a frame filename to a lookup key (e.g. `app.js`, `patch.js`, `hmr-3.hbc`). */
function normalizeScriptKey(file: string): string {
  const clean = file.replaceAll('\\', '/');
  const slash = clean.lastIndexOf('/');
  const base = slash >= 0 ? clean.slice(slash + 1) : clean;
  return base;
}

interface PlacedScriptEntry {
  modules: DevModulePlacement[];
  root: string;
  hbcMap?: {
    map: HermesSourceMap;
    decoded: DecodedSegment[][];
  };
  positions: Map<any, { where: (offset: number) => SourcePos; starts: number[] }>;
}

/**
 * Maintains in-memory source maps for one native target during a `bake dev` session:
 * - the active full bundle (`app.js` / `app.hbc`),
 * - every incremental HMR patch (`patch.js` / `hmr-<seq>.hbc`), capped to recent patches.
 */
export class DevSourceMapIndex {
  private readonly root: string;
  private full: PlacedScriptEntry | null = null;
  private readonly patches = new Map<string, PlacedScriptEntry>();
  private latestPatch: PlacedScriptEntry | null = null;
  private readonly maxPatches: number;

  constructor(root: string, maxPatches = 32) {
    this.root = realpathOr(root);
    this.maxPatches = maxPatches;
  }

  /** Record source maps from a full dev build (`devModules()`). */
  setFullBundle(modules: DevModulePlacement[], hbcMap?: HermesSourceMap | null): void {
    this.full = {
      modules,
      root: this.root,
      hbcMap: hbcMap ? { map: hbcMap, decoded: decodeMappings(hbcMap) } : undefined,
      positions: new Map(),
    };
    this.patches.clear();
    this.latestPatch = null;
  }

  /**
   * Record source maps for an incremental patch (`devPatch()`).
   * `scriptNames` typically includes `patch.js`, `patch.hbc`, and `hmr-<seq>.hbc`.
   */
  addPatch(
    scriptNames: string[],
    modules: { id: string; chunk: any; code: string }[],
    hbcMap?: HermesSourceMap | null,
  ): void {
    let line = 1;
    const placed: DevModulePlacement[] = modules.map((m) => {
      const entry = { ...m, line };
      line += m.code.split('\n').length - 1;
      return entry;
    });
    const entry: PlacedScriptEntry = {
      modules: placed,
      root: this.root,
      hbcMap: hbcMap ? { map: hbcMap, decoded: decodeMappings(hbcMap) } : undefined,
      positions: new Map(),
    };
    this.latestPatch = entry;
    for (const name of scriptNames) {
      this.patches.set(normalizeScriptKey(name), entry);
    }
    while (this.patches.size > this.maxPatches * 3) {
      const firstKey = this.patches.keys().next().value;
      if (firstKey === undefined) break;
      this.patches.delete(firstKey);
    }
  }

  /** Register an alias (e.g. `hmr-5.hbc`) pointing to the most recently built patch. */
  aliasLatestPatch(scriptName: string): void {
    if (this.latestPatch) {
      this.patches.set(normalizeScriptKey(scriptName), this.latestPatch);
    }
  }

  /** Lookup an original source location for a generated Hermes frame. */
  lookup(file: string, line: number, column: number, isBytecodeAddress = false): SourcePos | null {
    const key = normalizeScriptKey(file);
    let entry: PlacedScriptEntry | null = null;
    if (key === 'app.js' || key === 'app.hbc') {
      entry = this.full;
    } else if (this.patches.has(key)) {
      entry = this.patches.get(key)!;
    } else if (key === 'patch.js' || key === 'patch.hbc' || /^hmr-\d+\.(?:hbc|js)$/.test(key)) {
      entry = this.latestPatch;
    }
    if (!entry) return null;

    let jsLine = line;
    let jsColumn = column;

    // If Hermes reported a bytecode offset (line 1, col = byte offset) and we have an hbc.map,
    // first resolve the bytecode offset to the intermediate JS line/column.
    if (isBytecodeAddress && entry.hbcMap) {
      const mapped = lookupHbcOffset(entry.hbcMap.map, entry.hbcMap.decoded, line, column);
      if (mapped) {
        jsLine = mapped.line;
        jsColumn = mapped.column;
      }
    }

    return lookupInEntry(entry, jsLine, jsColumn);
  }

  /** Enumerate known app source modules (for CDP Debugger.scriptParsed / getScriptSource). */
  listAppSources(): { id: string; file: string; abs: string }[] {
    const entry = this.full;
    if (!entry) return [];
    const seen = new Set<string>();
    const out: { id: string; file: string; abs: string }[] = [];
    for (const m of entry.modules) {
      if (!isAppSourceFile(m.id)) continue;
      const abs = resolve(this.root, m.id);
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      out.push({ id: m.id, file: m.id, abs });
    }
    return out;
  }
}

/** Map a Hermes bytecode (1-based line, 1-based or 0-based byte column) through `hermesc -output-source-map`. */
export function lookupHbcOffset(
  map: HermesSourceMap,
  decoded: DecodedSegment[][],
  line: number,
  column: number,
): { line: number; column: number } | null {
  const lineIndex = Math.max(0, line - 1);
  const segs = decoded[lineIndex];
  if (!segs || !segs.length) return null;
  // Hermes bytecode offsets in stack traces are 0-based or 1-based columns on line 1.
  const targetCol = Math.max(0, column);
  let best: DecodedSegment | null = null;
  for (const s of segs) {
    if (s[0] <= targetCol) best = s;
    else break;
  }
  if (!best && segs.length > 0) best = segs[0];
  if (!best) return null;
  return { line: best[2] + 1, column: best[3] + 1 };
}

function lookupInEntry(entry: PlacedScriptEntry, line: number, column: number): SourcePos | null {
  let found: DevModulePlacement | null = null;
  for (const m of entry.modules) {
    if (m.line + FACTORY_HEAD_LINES <= line) found = m;
    else break;
  }
  if (!found || !found.chunk?.map) return null;
  let pos = entry.positions.get(found.chunk);
  if (!pos) {
    const map = found.chunk.map;
    const decoded = decodeMappings(map);
    const starts = lineStartsOf(found.chunk.code);
    const fallbackWhere = sourcePosition(
      found.chunk,
      entry.root,
      dirname(resolve(entry.root, 'dist', found.chunk.fileName)),
    );
    pos = {
      where: (offset: number) => {
        if (!originalPosition(map, decoded, starts, offset)) return null as unknown as SourcePos;
        return fallbackWhere(offset);
      },
      starts,
    };
    entry.positions.set(found.chunk, pos);
  }
  const localLine = line - (found.line + FACTORY_HEAD_LINES);
  if (localLine < 0 || localLine >= pos.starts.length) return null;
  return pos.where(pos.starts[localLine] + Math.max(0, column - 1)) ?? null;
}

const defaultReadSource: SourceReader = (absPath) => {
  try {
    if (!existsSync(absPath)) return null;
    return readFileSync(absPath, 'utf8');
  } catch {
    return null;
  }
};

/** Returns canonical path inside `root`, or null if `candidate` escapes `root` (prevents arbitrary local file reads). */
export function resolveInsideRoot(file: string, root: string): string | null {
  if (typeof file !== 'string' || !file || file.includes('\0')) return null;
  const canonicalRoot = realpathOr(root);
  const abs = isAbsolute(file) ? file : resolve(canonicalRoot, file);
  const canonicalFile = realpathOr(abs);
  const rel = relative(canonicalRoot, canonicalFile);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return canonicalFile;
}

/** Extract a 1-based line code frame with surrounding context lines (strictly confined to `root`). */
export function extractCodeFrame(
  file: string,
  line: number,
  column: number,
  root: string,
  contextLines = 3,
  readSource: SourceReader = defaultReadSource,
): CodeFrame | null {
  if (!file || line < 1) return null;
  const safeAbs = resolveInsideRoot(file, root);
  if (!safeAbs) return null;
  const text = readSource(safeAbs);
  if (text == null) return null;
  const allLines = text.split(/\r?\n/);
  if (line > allLines.length) return null;
  const start = Math.max(1, line - contextLines);
  const end = Math.min(allLines.length, line + contextLines);
  const rawTexts: string[] = [];
  for (let l = start; l <= end; l++) rawTexts.push(allLines[l - 1] ?? '');
  const highlighted = highlightCodeLines(file, rawTexts);
  const lines: CodeFrameLine[] = [];
  for (let l = start; l <= end; l++) {
    lines.push({
      line: l,
      text: rawTexts[l - start],
      highlight: l === line,
      tokens: highlighted[l - start],
    });
  }
  const rel = toProjectRelative(safeAbs, root);
  return {
    file: rel,
    line,
    column: Math.max(1, column),
    lines,
  };
}

function toProjectRelative(absPath: string, root: string): string {
  const rel = relative(realpathOr(root), realpathOr(absPath)).replaceAll('\\', '/');
  return rel.startsWith('..') || isAbsolute(rel) ? absPath.replaceAll('\\', '/') : rel;
}

/** Strip a dev-server origin (`http://localhost:5180/src/App.tsx` -> `/src/App.tsx`). */
export function stripOrigin(file: string): string {
  try {
    if (/^https?:\/\//.test(file)) {
      return new URL(file).pathname;
    }
  } catch {}
  return file;
}

/**
 * Symbolicate a raw runtime/HMR/rejection error into a structured `DevErrorPayload`
 * with source-mapped stack frames and a highlighted original code frame.
 */
export async function symbolicateError(
  input: RawErrorInput,
  index: DevSourceMapIndex | null | undefined,
  options: {
    root: string;
    webResolver?: WebFrameResolver;
    readSource?: SourceReader;
  },
): Promise<DevErrorPayload> {
  const readSource = options.readSource ?? defaultReadSource;
  const rawFrames = parseStackTrace(input.stack);
  const frames: SymbolicatedFrame[] = [];

  for (const rf of rawFrames) {
    let resolved: SourcePos | null = null;
    if (index) {
      resolved = index.lookup(rf.file, rf.line, rf.column, rf.isBytecodeAddress);
    }
    if (!resolved && options.webResolver) {
      resolved = await options.webResolver(stripOrigin(rf.file), rf.line, rf.column);
    }
    if (!resolved && /^https?:\/\//.test(rf.file)) {
      const urlPath = stripOrigin(rf.file).replace(/^\/+/, '');
      if (urlPath && !urlPath.startsWith('@') && !urlPath.startsWith('node_modules/')) {
        const safeAbs = resolveInsideRoot(urlPath, options.root);
        if (safeAbs && readSource(safeAbs) !== null) {
          resolved = { file: toProjectRelative(safeAbs, options.root), line: rf.line, column: rf.column, abs: safeAbs };
        }
      }
    }
    const finalFile = resolved ? resolved.file : stripOrigin(rf.file);
    const finalLine = resolved ? resolved.line : rf.line;
    const finalColumn = resolved ? resolved.column : rf.column;
    frames.push({
      functionName: rf.functionName,
      file: finalFile,
      line: finalLine,
      column: finalColumn,
      generatedFile: resolved ? rf.file : undefined,
      generatedLine: resolved ? rf.line : undefined,
      generatedColumn: resolved ? rf.column : undefined,
      isApp: isAppSourceFile(finalFile),
      symbolicated: Boolean(resolved),
    });
  }

  // If no frames came from stack, synthesize one from explicit file/line/column if given.
  if (!frames.length && input.file) {
    const file = input.file.replaceAll('\\', '/');
    frames.push({
      functionName: '<module>',
      file,
      line: input.line ?? 1,
      column: input.column ?? 1,
      isApp: isAppSourceFile(file),
      symbolicated: true,
    });
  }

  const primaryFrame = frames.find((f) => f.isApp) ?? frames[0] ?? null;
  const codeFrame = primaryFrame
    ? extractCodeFrame(primaryFrame.file, primaryFrame.line, primaryFrame.column, options.root, 3, readSource)
    : null;

  const title =
    input.name && !input.message.startsWith(input.name)
      ? `${input.name}: ${input.message.split('\n')[0]}`
      : input.message.split('\n')[0] || defaultTitle(input.kind);

  const payload: DevErrorPayload = {
    kind: input.kind,
    category: input.kind,
    title,
    message: input.message,
    target: input.target,
    build: input.build,
    timestamp: Date.now(),
    frames,
    codeFrame,
    rawStack: input.stack,
    ...(input.modules?.length ? { modules: input.modules } : {}),
  };
  payload.agentPrompt = formatErrorForAgent(payload);
  return payload;
}

const SYNTAX_ERROR_PATTERN =
  /\b(?:SyntaxError|ParseError|PARSE_ERROR)\b|Unexpected\s+(?:token|end\s+of|identifier|EOF|character|closing\s+tag|keyword)|Expected\s+(?:corresponding\s+closing\s+tag|identifier|expression|['"`)\]}:;>])|Expression\s+expected|Unterminated\s+(?:string|template|comment|JSX|regular\s+expression)/i;
const RULE_SUFFIX_PATTERN = /\(([a-z][a-z0-9]*(?:-[a-z0-9]+)+)\)\.?$/;
const KNOWN_FAIL_CLOSED_PREFIX =
  /^(?:global|intl|ui|safe-area|image|markup|native|subpath|signals|host|header|dialog|css|style|font|asset|router|screen|worker|wasm)-/;

/**
 * Extract an optional actionable hint ONLY when the compiler or fail-closed checker already
 * provides one (`help`, `hint`, or a fail-closed `Instead: ...` clause). Never synthesizes fixes.
 */
export function extractDiagnosticHint(
  err: any,
  rawMessage: string,
): { message: string; hint?: string; ruleId?: string; isStructuredRule?: boolean } {
  const clean = rawMessage.replace(/\u001b\[[0-9;]*m/g, '').trim();
  const firstLine = clean.split('\n')[0] ?? clean;
  const isPathLikeId =
    typeof err?.id === 'string' && (err.id.includes('/') || err.id.includes('\\') || err.id.includes('.'));
  const explicitRule =
    typeof err?.rule === 'string' && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(err.rule)
      ? err.rule
      : typeof err?.id === 'string' && !isPathLikeId && KNOWN_FAIL_CLOSED_PREFIX.test(err.id)
        ? err.id
        : undefined;
  const suffixRaw = RULE_SUFFIX_PATTERN.exec(clean)?.[1] ?? RULE_SUFFIX_PATTERN.exec(firstLine)?.[1];
  const hasInstead = /\s+Instead:\s+/.test(clean);
  const suffixRule = suffixRaw && (hasInstead || KNOWN_FAIL_CLOSED_PREFIX.test(suffixRaw)) ? suffixRaw : undefined;
  const ruleId = explicitRule ?? suffixRule;
  const isStructuredRule = Boolean(explicitRule || suffixRule);

  const explicitHint =
    (typeof err?.help === 'string' && err.help.trim()) ||
    (typeof err?.hint === 'string' && err.hint.trim()) ||
    undefined;
  if (explicitHint) {
    return { message: clean, hint: explicitHint, ruleId, isStructuredRule };
  }

  const insteadMatch = /\s+Instead:\s+([\s\S]+)$/.exec(clean);
  if (insteadMatch) {
    const body = clean.slice(0, insteadMatch.index).trim();
    const hintFirst = insteadMatch[1].split('\n')[0] ?? insteadMatch[1];
    const hintText = hintFirst.replace(RULE_SUFFIX_PATTERN, '').trim().replace(/\.$/, '');
    if (body && hintText) {
      return { message: body, hint: hintText, ruleId, isStructuredRule };
    }
  }

  return { message: clean, ruleId, isStructuredRule };
}

/** Classify a build-time error into `syntax`, `failClosed`, or `build` from structured metadata. */
export function classifyBuildDiagnostic(
  err: any,
  message: string,
  extractedRuleId?: string,
  isStructuredRule = Boolean(extractedRuleId),
): { category: 'syntax' | 'failClosed' | 'build'; ruleId?: string } {
  const code =
    typeof err?.code === 'string' ? err.code : typeof err?.pluginCode === 'string' ? err.pluginCode : undefined;
  if (code === 'PARSE_ERROR' || err?.pluginCode === 'PARSE_ERROR' || err?.name === 'SyntaxError') {
    return { category: 'syntax', ruleId: code || 'PARSE_ERROR' };
  }
  // Structured fail-closed rule takes precedence over substring syntax matching
  // (e.g. `native-deps-invalid` whose JSON error text mentions `Unexpected token`).
  if (isStructuredRule && extractedRuleId) {
    return { category: 'failClosed', ruleId: extractedRuleId };
  }
  if (SYNTAX_ERROR_PATTERN.test(message)) {
    return { category: 'syntax', ruleId: code || 'PARSE_ERROR' };
  }
  return { category: 'build', ruleId: code };
}

/** Build a structured `DevErrorPayload` from build / fail-closed / transform diagnostics. */
export function buildErrorPayload(options: {
  target: string;
  build?: number;
  diagnostics: string[];
  errors?: any[];
  root: string;
  readSource?: SourceReader;
}): DevErrorPayload {
  const readSource = options.readSource ?? defaultReadSource;
  const frames: SymbolicatedFrame[] = [];
  const items: DevDiagnosticItem[] = [];

  for (const err of options.errors ?? []) {
    const file =
      err?.file ??
      err?.loc?.file ??
      (typeof err?.id === 'string' && (err.id.includes('/') || err.id.includes('\\') || err.id.includes('.'))
        ? err.id
        : undefined);
    const line = Number(err?.line ?? err?.loc?.line ?? 0);
    const column = Number(err?.column ?? (err?.loc?.column != null ? err.loc.column + 1 : 1));
    const rel =
      typeof file === 'string' && file
        ? isAbsolute(file)
          ? toProjectRelative(file, options.root)
          : file.replaceAll('\\', '/')
        : undefined;
    const rawMsg = String(err?.message ?? err?.text ?? '').trim() || 'Build failed';
    const { message: cleanMsg, hint, ruleId: extractedRule, isStructuredRule } = extractDiagnosticHint(err, rawMsg);
    const { category, ruleId } = classifyBuildDiagnostic(err, rawMsg, extractedRule, isStructuredRule);
    const safeCol = Math.max(1, Number.isFinite(column) ? column : 1);
    const cf = rel && line > 0 ? extractCodeFrame(rel, line, safeCol, options.root, 3, readSource) : null;
    if (rel && line > 0) {
      frames.push({
        functionName: ruleId ? `[${ruleId}]` : '<build>',
        file: rel,
        line,
        column: safeCol,
        isApp: isAppSourceFile(rel),
        symbolicated: true,
      });
    }
    items.push({
      category,
      ...(ruleId ? { ruleId } : {}),
      title: cleanMsg.split('\n')[0] || 'Build failed',
      message: cleanMsg,
      ...(hint ? { hint } : {}),
      ...(rel ? { file: rel } : {}),
      ...(line > 0 ? { line, column: safeCol } : {}),
      codeFrame: cf,
    });
  }

  // Fall back to parsing `<file>:<line>:<col>: error: ...` (including Windows drive prefixes)
  // only when structured `options.errors` produced no items (avoids duplicate tabs).
  if (!items.length) {
    for (const diag of options.diagnostics) {
      const trimmed = diag.trim();
      if (!trimmed) continue;
      const m = /^((?:[A-Za-z]:)?[^\s:][^:\n]*?):(\d+):(\d+):\s*(?:error:\s*)?([\s\S]*)$/.exec(trimmed);
      if (m) {
        const rawFile = m[1];
        const file = isAbsolute(rawFile) ? toProjectRelative(rawFile, options.root) : rawFile.replaceAll('\\', '/');
        const line = Number(m[2]);
        const column = Math.max(1, Number(m[3]));
        const rawMsg = m[4].trim() || trimmed;
        const {
          message: cleanMsg,
          hint,
          ruleId: extractedRule,
          isStructuredRule,
        } = extractDiagnosticHint(null, rawMsg);
        const { category, ruleId } = classifyBuildDiagnostic(null, rawMsg, extractedRule, isStructuredRule);
        frames.push({
          functionName: ruleId ? `[${ruleId}]` : '<build>',
          file,
          line,
          column,
          isApp: isAppSourceFile(file),
          symbolicated: true,
        });
        items.push({
          category,
          ...(ruleId ? { ruleId } : {}),
          title: cleanMsg.split('\n')[0] || 'Build failed',
          message: cleanMsg,
          ...(hint ? { hint } : {}),
          file,
          line,
          column,
          codeFrame: extractCodeFrame(file, line, column, options.root, 3, readSource),
        });
      }
    }
  }

  // Ensure the primary app item sits at index 0 so `selectedIndex = 0` matches top-level payload fields.
  const primaryItemIndex = items.findIndex((it) => it.file && isAppSourceFile(it.file));
  if (primaryItemIndex > 0) {
    const [picked] = items.splice(primaryItemIndex, 1);
    items.unshift(picked);
  }

  const primary = frames.find((f) => f.isApp) ?? frames[0] ?? null;
  const primaryItem = items[0] ?? null;
  const codeFrame =
    primaryItem?.codeFrame ??
    (primary ? extractCodeFrame(primary.file, primary.line, primary.column, options.root, 3, readSource) : null);
  const rawJoined = options.diagnostics.join('\n') || primaryItem?.message || 'Build failed';
  const fallbackParsed = primaryItem
    ? {
        message: primaryItem.message,
        hint: primaryItem.hint,
        ruleId: primaryItem.ruleId,
        isStructuredRule: primaryItem.category === 'failClosed',
      }
    : extractDiagnosticHint(null, rawJoined);
  const { category, ruleId } = primaryItem
    ? { category: primaryItem.category, ruleId: primaryItem.ruleId }
    : classifyBuildDiagnostic(null, rawJoined, fallbackParsed.ruleId, fallbackParsed.isStructuredRule);

  const payload: DevErrorPayload = {
    kind: 'build',
    category,
    ...(ruleId ? { ruleId } : {}),
    ...(fallbackParsed.hint ? { hint: fallbackParsed.hint } : {}),
    title: primaryItem?.title ?? (rawJoined.split('\n')[0] || 'Build failed'),
    message: rawJoined,
    target: options.target,
    build: options.build,
    timestamp: Date.now(),
    frames,
    codeFrame,
    ...(items.length ? { items: items.slice(0, 12) } : {}),
  };
  payload.agentPrompt = formatErrorForAgent(payload);
  return payload;
}

function codeFenceLang(file: string): string {
  const lower = file.toLowerCase();
  if (lower.endsWith('.tsx') || lower.endsWith('.tsrx')) return 'tsx';
  if (lower.endsWith('.ts') || lower.endsWith('.mts') || lower.endsWith('.cts')) return 'ts';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'js';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.json')) return 'json';
  return '';
}

/**
 * Format a symbolicated `DevErrorPayload` as a concise, self-contained Markdown prompt
 * ready to paste directly into a coding agent (Claude Code, Codex, Cursor, Antigravity, etc.).
 */
export function formatErrorForAgent(payload: DevErrorPayload): string {
  const lines: string[] = [];
  const kindWord =
    payload.kind === 'hmr'
      ? 'HMR'
      : payload.kind === 'build'
        ? 'build'
        : payload.kind === 'unhandledRejection'
          ? 'unhandled promise rejection'
          : 'runtime';
  const targetMeta = [payload.target, payload.build ? `build #${payload.build}` : ''].filter(Boolean).join(', ');
  lines.push(`Fix this BakeNative ${kindWord} error${targetMeta ? ` (${targetMeta})` : ''}:`);
  lines.push('');
  lines.push(`**Error:** \`${payload.title || payload.message}\``);
  if (payload.message && payload.message !== payload.title && !payload.title.endsWith(`: ${payload.message}`)) {
    lines.push('');
    lines.push('```text');
    lines.push(payload.message.trim().slice(0, 1500));
    lines.push('```');
  }

  const primary = payload.codeFrame
    ? `${payload.codeFrame.file}:${payload.codeFrame.line}:${payload.codeFrame.column}`
    : payload.frames[0]
      ? `${payload.frames[0].file}:${payload.frames[0].line}:${payload.frames[0].column}`
      : null;
  if (primary) {
    lines.push(`**Location:** \`${primary}\``);
  }
  if (payload.hint) {
    lines.push(`**Hint:** ${payload.hint}`);
  }
  if (payload.modules?.length) {
    lines.push(`**Changed modules:** ${payload.modules.map((m) => `\`${m}\``).join(', ')}`);
  }

  if (payload.codeFrame?.lines?.length) {
    const cf = payload.codeFrame;
    const lang = codeFenceLang(cf.file);
    const pad = String(cf.lines[cf.lines.length - 1]?.line ?? cf.line).length;
    lines.push('');
    lines.push(`\`\`\`${lang}`);
    lines.push(`// ${cf.file}:${cf.line}:${cf.column}`);
    for (const row of cf.lines) {
      const marker = row.highlight ? '>' : ' ';
      lines.push(`${marker} ${String(row.line).padStart(pad)} | ${row.text}`);
      if (row.highlight && cf.column > 0) {
        lines.push(`  ${' '.repeat(pad)} | ${' '.repeat(Math.max(0, cf.column - 1))}^`);
      }
    }
    lines.push('```');
  }

  if (payload.frames.length) {
    lines.push('');
    lines.push('**Stack trace (source-mapped):**');
    for (const f of payload.frames.slice(0, 12)) {
      const fn = f.functionName && f.functionName !== '<anonymous>' ? `\`${f.functionName}\`` : '`<anonymous>`';
      const tag = f.isApp ? ' *(app)*' : '';
      lines.push(`- ${fn} at \`${f.file}:${f.line}:${f.column}\`${tag}`);
    }
  } else if (payload.rawStack) {
    lines.push('');
    lines.push('**Stack trace:**');
    lines.push('```text');
    lines.push(payload.rawStack.trim().slice(0, 1500));
    lines.push('```');
  }

  lines.push('');
  lines.push('Please identify the root cause in the app source file above and fix it.');
  return lines.join('\n');
}

/** Format a symbolicated `DevErrorPayload` as clean plain-text lines for the terminal. */
export function formatSymbolicatedError(payload: DevErrorPayload): string {
  const lines: string[] = [];
  lines.push(`[${payload.kind.toUpperCase()}] ${payload.title}`);
  if (payload.codeFrame) {
    const cf = payload.codeFrame;
    lines.push(`  at ${cf.file}:${cf.line}:${cf.column}`);
    const pad = String(cf.lines[cf.lines.length - 1]?.line ?? cf.line).length;
    for (const l of cf.lines) {
      const marker = l.highlight ? '>' : ' ';
      const num = String(l.line).padStart(pad, ' ');
      lines.push(`  ${marker} ${num} | ${l.text}`);
      if (l.highlight) {
        const caretPad = ' '.repeat(Math.max(0, cf.column - 1));
        lines.push(`    ${' '.repeat(pad)} | ${caretPad}^`);
      }
    }
  }
  if (payload.frames.length) {
    lines.push('  Stack trace (source-mapped):');
    for (const f of payload.frames.slice(0, 12)) {
      const fn = f.functionName && f.functionName !== '<anonymous>' ? `${f.functionName} ` : '';
      lines.push(`    at ${fn}(${f.file}:${f.line}:${f.column})`);
    }
  }
  return lines.join('\n');
}

function defaultTitle(kind: DevErrorKind): string {
  switch (kind) {
    case 'build':
      return 'Build Error';
    case 'hmr':
      return 'HMR Error';
    case 'unhandledRejection':
      return 'Unhandled Promise Rejection';
    default:
      return 'Runtime Error';
  }
}
