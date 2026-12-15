// Production crash stack trace parser, multi-chunk Hermes/JS symbolicator, code frame extractor,
// and symbol bundle integrity verifier.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  isAppSourceFile,
  parseStackTrace,
  resolveInsideRoot,
  stripOrigin,
  type RawStackFrame,
} from '../dev-symbolicate.ts';
import type { SymbolsManifest } from './compose.ts';
import { decodeFullMappings, lookupSegment, normalizeSourceMap, type FullSegment, type SourceMapV3 } from './vlq.ts';

export interface LoadedSourceMap {
  id: string;
  filePath: string;
  map: SourceMapV3;
  decoded: FullSegment[][];
  debugId?: string;
  sourceUrl?: string;
  isHermesBytecodeMap: boolean;
}

export interface SymbolicationContext {
  maps: LoadedSourceMap[];
  manifest?: SymbolsManifest;
  byKey: Map<string, LoadedSourceMap>;
  byDebugId: Map<string, LoadedSourceMap>;
}

export interface ProductionCodeFrameLine {
  line: number;
  text: string;
  highlight: boolean;
}

export interface ProductionCodeFrame {
  file: string;
  line: number;
  column: number;
  lines: ProductionCodeFrameLine[];
}

export interface SymbolicatedCrashFrame {
  functionName: string;
  file: string;
  line: number;
  column: number;
  generatedFile: string;
  generatedLine: number;
  generatedColumn: number;
  isBytecodeAddress: boolean;
  isApp: boolean;
  symbolicated: boolean;
  debugId?: string;
  raw: string;
}

export interface SymbolicationResult {
  header: string[];
  frames: SymbolicatedCrashFrame[];
  topAppFrame: SymbolicatedCrashFrame | null;
  codeFrame: ProductionCodeFrame | null;
  debugIds: string[];
  symbolicatedCount: number;
  totalFrames: number;
}

export interface SymbolsVerificationIssue {
  bundle: string;
  message: string;
}

export interface SymbolsVerificationReport {
  ok: boolean;
  symbolsDir: string;
  manifest: SymbolsManifest | null;
  checkedBundles: number;
  issues: SymbolsVerificationIssue[];
}

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeFrameKey(file: string): string {
  const clean = stripOrigin(file).replaceAll('\\', '/').replace(/^\/+/, '');
  return clean;
}

function indexLoadedMap(
  byKey: Map<string, LoadedSourceMap>,
  byDebugId: Map<string, LoadedSourceMap>,
  loaded: LoadedSourceMap,
): void {
  const keys = new Set<string>();
  const addVariants = (raw?: string) => {
    if (!raw) return;
    const norm = raw.replaceAll('\\', '/').replace(/^\/+/, '');
    keys.add(norm);
    keys.add(basename(norm));
    if (norm.endsWith('.hbc')) {
      keys.add(norm.slice(0, -4) + '.js');
      keys.add(basename(norm, '.hbc') + '.js');
    } else if (norm.endsWith('.js')) {
      keys.add(norm.slice(0, -3) + '.hbc');
      keys.add(basename(norm, '.js') + '.hbc');
    }
    // Strip content hash from `chunks/<logical>-<hash8>.hbc` -> `chunks/<logical>.hbc` / `.js`
    const hashed = /^(chunks\/.+)-[0-9a-f]{6,16}\.(hbc|js)$/i.exec(norm);
    if (hashed) {
      keys.add(`${hashed[1]}.hbc`);
      keys.add(`${hashed[1]}.js`);
      keys.add(basename(`${hashed[1]}.hbc`));
      keys.add(basename(`${hashed[1]}.js`));
    }
  };
  addVariants(loaded.id);
  addVariants(loaded.map.file);
  addVariants(loaded.sourceUrl);
  for (const k of keys) {
    if (!byKey.has(k)) byKey.set(k, loaded);
  }
  if (loaded.debugId) {
    byDebugId.set(loaded.debugId.toLowerCase(), loaded);
  }
}

/**
 * `root`: the map is a plain bundler map (a web `.js.map`), whose `sources` are relative to the
 * map's own folder; they are rewritten relative to the project root, as composed symbols already are.
 */
function loadOneMap(
  filePath: string,
  id: string,
  meta?: { debugId?: string; sourceUrl?: string },
  root?: string,
): LoadedSourceMap {
  const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as SourceMapV3;
  if (parsed.version !== 3 || typeof parsed.mappings !== 'string' || !Array.isArray(parsed.sources)) {
    throw new Error(`Invalid Source Map v3 file: ${filePath}`);
  }
  const debugId = meta?.debugId ?? parsed.debugId;
  const isHermesBytecodeMap = Boolean(parsed.x_hermes_function_offsets) || filePath.endsWith('.hbc.map');
  const map =
    root && !isHermesBytecodeMap ? normalizeSourceMap(parsed, { root, mapDir: dirname(filePath) }) : parsed;
  return {
    id,
    filePath,
    map,
    decoded: decodeFullMappings(map.mappings),
    debugId,
    sourceUrl: meta?.sourceUrl,
    isHermesBytecodeMap,
  };
}

function walkMapFiles(dir: string, prefix = ''): { rel: string; abs: string }[] {
  const out: { rel: string; abs: string }[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...walkMapFiles(abs, rel));
    } else if (entry.isFile() && entry.name.endsWith('.map')) {
      out.push({ rel, abs });
    }
  }
  return out;
}

/**
 * Load source maps for production symbolication from:
 * - an explicit `.map` file path,
 * - a `dist/symbols/<target>` directory containing `symbols.json`,
 * - any directory containing `.hbc.map` / `.js.map` files (such as `dist/web`), or
 * - a `--target` resolved under `<root>/<out>/symbols/<target>` (or `<root>/<out>/web` for web).
 */
export function loadSymbolicationContext(options: {
  mapPath?: string;
  target?: string;
  root?: string;
  out?: string;
}): SymbolicationContext {
  const root = resolve(options.root ?? '.');
  const outDir = resolve(root, options.out ?? 'dist');
  let location = options.mapPath ? resolve(options.mapPath) : null;

  if (!location && options.target) {
    if (options.target === 'web') {
      location = join(outDir, 'web');
    } else {
      location = join(outDir, 'symbols', options.target);
    }
  }
  if (!location) {
    throw new Error(
      'Specify --map <path-to-map-or-symbols-dir> or --target <ios|android|mac|windows|web> to locate production source maps.',
    );
  }
  if (!existsSync(location)) {
    throw new Error(
      `Source maps not found at ${location}. Run \`bake build${options.target ? ` --target ${options.target}` : ''}\` first to generate dist/symbols/.`,
    );
  }

  const maps: LoadedSourceMap[] = [];
  const byKey = new Map<string, LoadedSourceMap>();
  const byDebugId = new Map<string, LoadedSourceMap>();
  let manifest: SymbolsManifest | undefined;

  const st = statSync(location);
  if (st.isFile()) {
    const id = basename(location).replace(/\.map$/, '');
    const loaded = loadOneMap(location, id, undefined, root);
    maps.push(loaded);
    indexLoadedMap(byKey, byDebugId, loaded);
  } else {
    const manifestPath = join(location, 'symbols.json');
    if (existsSync(manifestPath)) {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as SymbolsManifest;
      for (const [hbcRel, entry] of Object.entries(manifest.bundles ?? {})) {
        const mapPath = resolveInsideRoot(entry.map, location);
        if (!mapPath) {
          throw new Error(
            `Invalid symbols.json entry "${hbcRel}": map path ${JSON.stringify(entry.map)} escapes ${location}`,
          );
        }
        if (!existsSync(mapPath)) continue;
        const loaded = loadOneMap(mapPath, hbcRel, { debugId: entry.debugId, sourceUrl: entry.sourceUrl });
        maps.push(loaded);
        indexLoadedMap(byKey, byDebugId, loaded);
      }
    } else {
      for (const { rel, abs } of walkMapFiles(location)) {
        const id = rel.replace(/\.map$/, '');
        const loaded = loadOneMap(abs, id, undefined, root);
        maps.push(loaded);
        indexLoadedMap(byKey, byDebugId, loaded);
      }
    }
  }

  if (maps.length === 0) {
    throw new Error(`No .map files found in ${location}.`);
  }

  return { maps, manifest, byKey, byDebugId };
}

/** Build an in-memory `SymbolicationContext` directly from `SourceMapV3` objects (for tests & API users). */
export function createSymbolicationContext(
  entries: { id: string; map: SourceMapV3; sourceUrl?: string }[],
): SymbolicationContext {
  const maps: LoadedSourceMap[] = [];
  const byKey = new Map<string, LoadedSourceMap>();
  const byDebugId = new Map<string, LoadedSourceMap>();
  for (const e of entries) {
    const loaded: LoadedSourceMap = {
      id: e.id,
      filePath: `${e.id}.map`,
      map: e.map,
      decoded: decodeFullMappings(e.map.mappings),
      debugId: e.map.debugId,
      sourceUrl: e.sourceUrl,
      isHermesBytecodeMap: Boolean(e.map.x_hermes_function_offsets) || e.id.endsWith('.hbc'),
    };
    maps.push(loaded);
    indexLoadedMap(byKey, byDebugId, loaded);
  }
  return { maps, byKey, byDebugId };
}

interface ParsedCrashFrame extends RawStackFrame {
  hermesSegment?: string;
  hermesFunctionIndex?: number;
}

/**
 * Parse Hermes 3-number frames (`at fn (app.hbc:0:2:6)` -> segment 0, funcIdx 2, offset 6)
 * as well as all standard Hermes, V8, and JSC frames.
 */
function parseCrashFrames(input: string): ParsedCrashFrame[] {
  const frames: ParsedCrashFrame[] = [];
  for (const rawLine of input.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const hermes3 = /^at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+):(\d+)\)?$/.exec(line);
    if (hermes3 && !/^https?:\/\//.test(hermes3[2])) {
      const fn = (hermes3[1] ?? '').trim();
      frames.push({
        functionName: !fn || fn === 'anonymous' ? '<anonymous>' : fn,
        file: hermes3[2].trim(),
        line: Number(hermes3[4]),
        column: Number(hermes3[5]),
        hermesSegment: hermes3[3],
        hermesFunctionIndex: Number(hermes3[4]),
        raw: line,
      });
      continue;
    }
    const parsed = parseStackTrace(line);
    for (const f of parsed) frames.push(f);
  }
  return frames;
}

function matchMapForFrame(
  ctx: SymbolicationContext,
  frame: ParsedCrashFrame,
  preferredDebugId?: string,
): LoadedSourceMap | null {
  const norm = normalizeFrameKey(frame.file);
  const direct = ctx.byKey.get(norm) ?? ctx.byKey.get(basename(norm));
  if (direct) return direct;
  // Suffix match for full URLs or nested bundle asset paths (e.g. `assets/index-abc.js` or `file:///.../chunks/a.hbc`).
  for (const [key, map] of ctx.byKey) {
    if (norm.endsWith('/' + key) || norm === key) return map;
  }
  if (preferredDebugId) {
    const byId = ctx.byDebugId.get(preferredDebugId.toLowerCase());
    if (byId) return byId;
  }
  // Single-map fallback: only when the frame isn't obviously an unrelated external HTTP origin.
  if (ctx.maps.length === 1 && !/^https?:\/\//.test(frame.file)) return ctx.maps[0];
  return null;
}

/**
 * Resolve one raw stack frame against a loaded source map.
 * Supports:
 * 1. Explicit Hermes 3-number frames (`app.hbc:<segment>:<funcIdx>:<byteOffset>`) via `x_hermes_function_offsets`.
 * 2. Hermes virtual bytecode offsets (`address at app.hbc:1:420` or `app.hbc:1:420` on composed `.hbc.map`).
 * 3. Hermes 2-number function-index frames (`app.hbc:<funcIdx>:<byteOffset>` when `funcIdx >= 2` or `funcIdx === 0`).
 * 4. Standard 1-based line:column JS maps (`app.js:12:34` or web `assets/index-abc.js:1:4200`).
 */
export function resolveFrame(
  loaded: LoadedSourceMap,
  frame: ParsedCrashFrame,
): { file: string; line: number; column: number; name?: string; sourceIndex: number } | null {
  let seg: FullSegment | null = null;

  if (loaded.isHermesBytecodeMap) {
    const col = Math.max(0, frame.column);

    if (frame.hermesFunctionIndex !== undefined && loaded.map.x_hermes_function_offsets) {
      const segKey = frame.hermesSegment ?? '0';
      const segOffsets = loaded.map.x_hermes_function_offsets[segKey];
      if (
        Array.isArray(segOffsets) &&
        frame.hermesFunctionIndex >= 0 &&
        frame.hermesFunctionIndex < segOffsets.length
      ) {
        const virtualOffset = segOffsets[frame.hermesFunctionIndex] + col;
        seg = lookupSegment(loaded.decoded, 0, virtualOffset, { allowFirstOnLine: true });
      }
    } else if (frame.isBytecodeAddress || frame.line === 1) {
      // Hermes `address at file:1:<virtualOffset>` (and Sentry's stripped `file:1:<virtualOffset>`)
      // uses line 1 (0-based line 0) and 0-based virtual bytecode offset.
      seg = lookupSegment(loaded.decoded, 0, col, { allowFirstOnLine: true });
    } else if (loaded.map.x_hermes_function_offsets) {
      const segOffsets = loaded.map.x_hermes_function_offsets['0'];
      if (Array.isArray(segOffsets) && frame.line >= 0 && frame.line < segOffsets.length) {
        const virtualOffset = segOffsets[frame.line] + col;
        seg = lookupSegment(loaded.decoded, 0, virtualOffset, { allowFirstOnLine: true });
      }
    }
    const line1 = Math.max(1, frame.line);
    if (!seg && line1 - 1 < loaded.decoded.length) {
      seg = lookupSegment(loaded.decoded, line1 - 1, Math.max(0, col - 1), {
        allowFirstOnLine: true,
        allowPreviousLineFallback: true,
      });
    }
  } else {
    seg = lookupSegment(loaded.decoded, Math.max(0, frame.line - 1), Math.max(0, frame.column - 1), {
      allowFirstOnLine: true,
      allowPreviousLineFallback: true,
    });
  }

  if (!seg) return null;
  const sourceIndex = seg[1];
  const file = loaded.map.sources[sourceIndex];
  if (!file) return null;
  const name = seg.length === 5 && seg[4] !== undefined ? loaded.map.names?.[seg[4]] : undefined;
  return {
    file: file.replaceAll('\\', '/'),
    line: seg[2] + 1,
    column: seg[3] + 1,
    name,
    sourceIndex,
  };
}

function extractCrashCodeFrame(
  loaded: LoadedSourceMap | null,
  sourceIndex: number,
  file: string,
  line: number,
  column: number,
  contextLines: number,
  root?: string,
): ProductionCodeFrame | null {
  if (contextLines <= 0 || line < 1) return null;
  let sourceText: string | null = null;
  if (loaded?.map.sourcesContent && typeof loaded.map.sourcesContent[sourceIndex] === 'string') {
    sourceText = loaded.map.sourcesContent[sourceIndex];
  } else if (root) {
    const safeAbs = resolveInsideRoot(file, root);
    if (safeAbs && existsSync(safeAbs)) {
      try {
        sourceText = readFileSync(safeAbs, 'utf8');
      } catch {
        sourceText = null;
      }
    }
  }
  if (sourceText == null) return null;
  const allLines = sourceText.split(/\r?\n/);
  if (line > allLines.length) return null;
  const start = Math.max(1, line - contextLines);
  const end = Math.min(allLines.length, line + contextLines);
  const lines: ProductionCodeFrameLine[] = [];
  for (let l = start; l <= end; l++) {
    lines.push({ line: l, text: allLines[l - 1] ?? '', highlight: l === line });
  }
  return { file, line, column: Math.max(1, column), lines };
}

/**
 * Symbolicate a full production crash stack trace string using loaded source maps.
 */
export function symbolicateCrash(
  input: string,
  ctx: SymbolicationContext,
  options: { root?: string; contextLines?: number; debugId?: string } = {},
): SymbolicationResult {
  if (options.debugId && !ctx.byDebugId.has(options.debugId.toLowerCase())) {
    throw new Error(
      `Debug ID ${JSON.stringify(options.debugId)} not found in loaded source maps (available: ${[...ctx.byDebugId.keys()].join(', ') || 'none'}).`,
    );
  }
  const contextLines = options.contextLines ?? 3;
  const rawLines = input.split(/\r?\n/);
  const header: string[] = [];
  let sawFrame = false;

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (parseCrashFrames(trimmed).length > 0) {
      sawFrame = true;
      break;
    }
    if (!sawFrame) header.push(line);
  }

  const rawFrames = parseCrashFrames(input);
  const frames: SymbolicatedCrashFrame[] = [];
  const debugIdSet = new Set<string>();
  let topAppMap: LoadedSourceMap | null = null;
  let topAppSourceIndex = -1;
  let topAppFrame: SymbolicatedCrashFrame | null = null;

  for (const rf of rawFrames) {
    const matched = matchMapForFrame(ctx, rf, options.debugId);
    const resolved = matched ? resolveFrame(matched, rf) : null;
    if (matched?.debugId) debugIdSet.add(matched.debugId);

    const finalFile = resolved ? resolved.file : stripOrigin(rf.file);
    const finalLine = resolved ? resolved.line : rf.line;
    const finalColumn = resolved ? resolved.column : rf.column;
    const fnName =
      rf.functionName !== '<anonymous>' ? rf.functionName : resolved?.name ? resolved.name : rf.functionName;
    const isApp = isAppSourceFile(finalFile);

    const frame: SymbolicatedCrashFrame = {
      functionName: fnName,
      file: finalFile,
      line: finalLine,
      column: finalColumn,
      generatedFile: rf.file,
      generatedLine: rf.line,
      generatedColumn: rf.column,
      isBytecodeAddress: Boolean(rf.isBytecodeAddress),
      isApp,
      symbolicated: Boolean(resolved),
      ...(matched?.debugId ? { debugId: matched.debugId } : {}),
      raw: rf.raw,
    };
    frames.push(frame);
    if (!topAppFrame && isApp && resolved) {
      topAppFrame = frame;
      topAppMap = matched;
      topAppSourceIndex = resolved.sourceIndex;
    }
  }

  if (!topAppFrame) {
    const firstSymIdx = frames.findIndex((f) => f.symbolicated);
    if (firstSymIdx >= 0) {
      topAppFrame = frames[firstSymIdx];
      const rf = rawFrames[firstSymIdx];
      topAppMap = matchMapForFrame(ctx, rf, options.debugId);
      topAppSourceIndex = topAppMap ? (resolveFrame(topAppMap, rf)?.sourceIndex ?? -1) : -1;
    }
  }

  const codeFrame =
    topAppFrame && topAppSourceIndex >= 0
      ? extractCrashCodeFrame(
          topAppMap,
          topAppSourceIndex,
          topAppFrame.file,
          topAppFrame.line,
          topAppFrame.column,
          contextLines,
          options.root,
        )
      : null;

  return {
    header,
    frames,
    topAppFrame,
    codeFrame,
    debugIds: [...debugIdSet],
    symbolicatedCount: frames.filter((f) => f.symbolicated).length,
    totalFrames: frames.length,
  };
}

/** Format a symbolicated crash trace for terminal display or incident logs. */
export function formatSymbolicatedText(result: SymbolicationResult): string {
  const lines: string[] = [];
  for (const h of result.header) lines.push(h);

  for (const f of result.frames) {
    const loc = `${f.file}:${f.line}:${f.column}`;
    const fn = f.functionName && f.functionName !== '<anonymous>' ? `${f.functionName} (${loc})` : loc;
    const tag = f.symbolicated ? '' : ' [unmapped]';
    lines.push(`    at ${fn}${tag}`);
  }

  if (result.codeFrame) {
    const cf = result.codeFrame;
    const width = String(cf.lines[cf.lines.length - 1]?.line ?? cf.line).length;
    lines.push('');
    lines.push(`Source (${cf.file}:${cf.line}:${cf.column}):`);
    for (const row of cf.lines) {
      const marker = row.highlight ? '>' : ' ';
      const num = String(row.line).padStart(width, ' ');
      lines.push(`  ${marker} ${num} | ${row.text}`);
      if (row.highlight) {
        const pad = ' '.repeat(Math.max(0, cf.column - 1));
        lines.push(`    ${' '.repeat(width)} | ${pad}^`);
      }
    }
  }

  return lines.join('\n');
}

/**
 * Verify a `dist/symbols/<target>/` directory: checks `symbols.json`, every `.hbc.map` JSON/v3
 * structure, valid Debug IDs, and (when `bundleDir` exists) exact SHA-256 pairing against `.hbc`.
 */
export function verifySymbolsDir(symbolsDir: string, bundleDir?: string): SymbolsVerificationReport {
  const issues: SymbolsVerificationIssue[] = [];
  const manifestPath = join(symbolsDir, 'symbols.json');
  if (!existsSync(manifestPath)) {
    return {
      ok: false,
      symbolsDir,
      manifest: null,
      checkedBundles: 0,
      issues: [{ bundle: 'symbols.json', message: `Missing symbols.json in ${symbolsDir}` }],
    };
  }

  let manifest: SymbolsManifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as SymbolsManifest;
  } catch (err: any) {
    return {
      ok: false,
      symbolsDir,
      manifest: null,
      checkedBundles: 0,
      issues: [{ bundle: 'symbols.json', message: `Invalid JSON in symbols.json: ${err?.message ?? err}` }],
    };
  }

  const entries = Object.entries(manifest.bundles ?? {});
  for (const [hbcRel, entry] of entries) {
    if (!UUID_V4_RE.test(entry.debugId ?? '')) {
      issues.push({ bundle: hbcRel, message: `Invalid UUID v4 debugId: ${JSON.stringify(entry.debugId)}` });
    }
    const mapPath = resolveInsideRoot(entry.map, symbolsDir);
    if (!mapPath) {
      issues.push({ bundle: hbcRel, message: `Source map path escapes symbols directory: ${entry.map}` });
      continue;
    }
    if (!existsSync(mapPath)) {
      issues.push({ bundle: hbcRel, message: `Missing source map file: ${entry.map}` });
      continue;
    }
    try {
      const parsed = JSON.parse(readFileSync(mapPath, 'utf8')) as SourceMapV3;
      if (parsed.version !== 3 || !Array.isArray(parsed.sources) || typeof parsed.mappings !== 'string') {
        issues.push({ bundle: hbcRel, message: `${entry.map} is not a valid Source Map v3` });
      }
      if (parsed.debugId !== entry.debugId) {
        issues.push({
          bundle: hbcRel,
          message: `debugId mismatch: symbols.json has ${entry.debugId}, ${entry.map} has ${parsed.debugId}`,
        });
      }
    } catch (err: any) {
      issues.push({ bundle: hbcRel, message: `Failed to parse ${entry.map}: ${err?.message ?? err}` });
    }

    if (bundleDir) {
      const hbcPath = resolveInsideRoot(hbcRel, bundleDir);
      if (!hbcPath) {
        issues.push({ bundle: hbcRel, message: `Bundle path escapes bundle directory: ${hbcRel}` });
        continue;
      }
      if (!existsSync(hbcPath)) {
        issues.push({ bundle: hbcRel, message: `Missing compiled bundle ${hbcRel} in ${bundleDir}` });
      } else {
        const actualSha = createHash('sha256').update(readFileSync(hbcPath)).digest('hex');
        if (actualSha !== entry.sha256) {
          issues.push({
            bundle: hbcRel,
            message: `SHA-256 mismatch with ${hbcPath} (symbols are stale; rebuild the target)`,
          });
        }
      }
      const leakedMap = resolveInsideRoot(`${hbcRel}.map`, bundleDir);
      if (leakedMap && existsSync(leakedMap)) {
        issues.push({
          bundle: hbcRel,
          message: `Leaked source map ${hbcRel}.map found inside shipped bundle directory ${bundleDir}`,
        });
      }
    }
  }

  return {
    ok: issues.length === 0,
    symbolsDir,
    manifest,
    checkedBundles: entries.length,
    issues,
  };
}
