// Two-stage Source Map v3 composition (TS/TSX/TSRX -> intermediate JS -> Hermes .hbc bytecode)
// and isolated production symbol directory emission (`dist/symbols/<target>/`).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  decodeFullMappings,
  encodeFullMappings,
  lookupSegment,
  normalizeSourceMap,
  shiftSourceMap,
  type FullSegment,
  type SourceMapV3,
} from './vlq.ts';

export interface SymbolBundleEntry {
  /** Path to the composed source map, relative to `dist/symbols/<target>/`. */
  map: string;
  /** Deterministic RFC 4122 UUID v4 Debug ID matching `globalThis._debugIds` and `//# debugId=`. */
  debugId: string;
  /** SHA-256 hex digest of the compiled `.hbc` bytecode file. */
  sha256: string;
  /** Script sourceURL embedded in the bytecode (e.g. `app.js`, `chunks/app-main.js`). */
  sourceUrl: string;
  /** Number of unique original source files referenced in the composed map. */
  sources: number;
  /** Whether the map includes `x_hermes_function_offsets` for bytecode-offset symbolication. */
  hasHermesOffsets: boolean;
}

export interface SymbolsManifest {
  version: 1;
  target: string;
  renderer: string;
  hbcIdentity: string;
  hermesBytecode: number;
  bundles: Record<string, SymbolBundleEntry>;
}

export interface ComposeOptions {
  /** Output bundle filename recorded in the composed map's `file` field (e.g. `app.hbc`). */
  file?: string;
  /** Deterministic Debug ID attached to the composed map. */
  debugId?: string;
}

/**
 * Compose an intermediate JS source map (`TS/TSX/TSRX -> JS`) with a Hermes bytecode source map
 * (`JS -> .hbc` produced by `hermesc -output-source-map`).
 *
 * The resulting Source Map v3 maps Hermes bytecode offsets directly back to original TS/TSX/TSRX
 * files, lines, columns, and symbol names while preserving `x_hermes_function_offsets`,
 * `sourcesContent`, and `debugId` for CLI symbolication and Sentry/Bugsnag upload.
 */
export function composeSourceMaps(jsMap: SourceMapV3, hbcMap: SourceMapV3, options: ComposeOptions = {}): SourceMapV3 {
  const decodedJs = decodeFullMappings(jsMap.mappings);
  const decodedHbc = decodeFullMappings(hbcMap.mappings);
  const jsSources = jsMap.sources ?? [];
  const jsContent = jsMap.sourcesContent ?? [];
  const jsNames = jsMap.names ?? [];
  const hbcNames = hbcMap.names ?? [];

  const sourceIndexMap = new Map<number, number>();
  const outSources: string[] = [];
  const outSourcesContent: (string | null)[] = [];
  const nameIndexMap = new Map<string, number>();
  const outNames: string[] = [];

  const internSource = (oldIdx: number): number => {
    const existing = sourceIndexMap.get(oldIdx);
    if (existing !== undefined) return existing;
    const next = outSources.length;
    sourceIndexMap.set(oldIdx, next);
    outSources.push(jsSources[oldIdx] ?? '');
    outSourcesContent.push(typeof jsContent[oldIdx] === 'string' ? jsContent[oldIdx] : null);
    return next;
  };

  const internName = (name: string): number => {
    const existing = nameIndexMap.get(name);
    if (existing !== undefined) return existing;
    const next = outNames.length;
    nameIndexMap.set(name, next);
    outNames.push(name);
    return next;
  };

  const outLines: FullSegment[][] = new Array(decodedHbc.length);
  for (let l = 0; l < decodedHbc.length; l++) {
    const hbcSegs = decodedHbc[l];
    const composed: FullSegment[] = [];
    for (let i = 0; i < hbcSegs.length; i++) {
      const seg = hbcSegs[i];
      const genCol = seg[0];
      const jsLine = seg[2];
      const jsCol = seg[3];
      const hit = lookupSegment(decodedJs, jsLine, jsCol, {
        allowFirstOnLine: false,
        allowPreviousLineFallback: jsLine > 0,
      });
      if (!hit) continue;
      const newSrc = internSource(hit[1]);
      const origLine = hit[2];
      const origCol = hit[3];
      const resolvedName =
        hit.length === 5 && hit[4] !== undefined
          ? jsNames[hit[4]]
          : seg.length === 5 && seg[4] !== undefined
            ? hbcNames[seg[4]]
            : undefined;
      if (resolvedName !== undefined) {
        composed.push([genCol, newSrc, origLine, origCol, internName(resolvedName)]);
      } else {
        composed.push([genCol, newSrc, origLine, origCol]);
      }
    }
    outLines[l] = composed;
  }

  return {
    version: 3,
    ...(options.file ? { file: options.file } : hbcMap.file ? { file: hbcMap.file } : {}),
    sources: outSources,
    sourcesContent: outSourcesContent,
    names: outNames,
    mappings: encodeFullMappings(outLines),
    ...(options.debugId ? { debugId: options.debugId } : hbcMap.debugId ? { debugId: hbcMap.debugId } : {}),
    ...(hbcMap.x_hermes_function_offsets ? { x_hermes_function_offsets: hbcMap.x_hermes_function_offsets } : {}),
  };
}

export interface BundleSourceMapInput {
  /** Bundle-relative `.hbc` path (e.g. `app.hbc`, `chunks/app-main-1234abcd.hbc`). */
  hbcRel: string;
  /** Script sourceURL embedded in bytecode (e.g. `app.js`, `chunks/app-main.js`). */
  sourceUrl: string;
  /** SHA-256 hex of the compiled `.hbc` bytes. */
  hbcSha256: string;
  /** Deterministic Debug ID injected into the bundle before `hermesc`. */
  debugId: string;
  /** Rolldown Source Map v3 for the intermediate JS chunk (undefined for synthetic boot shells). */
  jsMap?: SourceMapV3 | null;
  /** Directory from which Rolldown resolved relative `jsMap.sources` paths. */
  jsMapDir: string;
  /** Number of prepended full lines before the chunk body (e.g. `intlBootstrap`). */
  lineShift?: number;
  /** Column offset on line 0 before the chunk body (e.g. CJS wrapper prefix). */
  firstLineColShift?: number;
}

export interface EmitSymbolsOptions {
  root: string;
  target: string;
  renderer: string;
  /** Shipped bundle directory (`dist/<target>`), where raw `hermesc` `.hbc.map` files were written. */
  bundleDir: string;
  /** Isolated output directory for composed production maps (`dist/symbols/<target>`). */
  symbolsDir: string;
  hbcIdentity: string;
  hermesBytecode: number;
  bundles: BundleSourceMapInput[];
  includeSourcesContent?: boolean;
}

/**
 * Consume raw `hermesc` `.hbc.map` files from `bundleDir` (deleting them from `bundleDir` so no
 * `.map` ever ships inside an OTA bundle, APK, or XCFramework), compose each with its Rolldown
 * TS/TSX source map, and write the final symbol bundle + `symbols.json` into `symbolsDir`.
 */
export function emitProductionSymbols(options: EmitSymbolsOptions): SymbolsManifest {
  rmSync(options.symbolsDir, { recursive: true, force: true });
  mkdirSync(options.symbolsDir, { recursive: true });

  const manifest: SymbolsManifest = {
    version: 1,
    target: options.target,
    renderer: options.renderer,
    hbcIdentity: options.hbcIdentity,
    hermesBytecode: options.hermesBytecode,
    bundles: {},
  };

  for (const item of options.bundles) {
    const rawHbcMapPath = join(options.bundleDir, `${item.hbcRel}.map`);
    let rawHbcMap: SourceMapV3 | null = null;
    if (existsSync(rawHbcMapPath)) {
      rawHbcMap = JSON.parse(readFileSync(rawHbcMapPath, 'utf8')) as SourceMapV3;
      // Remove raw intermediate map from the shipped bundle directory immediately.
      rmSync(rawHbcMapPath, { force: true });
    }

    const normalizedJsMap = item.jsMap
      ? shiftSourceMap(
          normalizeSourceMap(item.jsMap, {
            root: options.root,
            mapDir: item.jsMapDir,
            file: item.sourceUrl,
            includeSourcesContent: options.includeSourcesContent !== false,
          }),
          item.lineShift ?? 0,
          item.firstLineColShift ?? 0,
        )
      : null;

    let finalMap: SourceMapV3;
    if (rawHbcMap && normalizedJsMap) {
      finalMap = composeSourceMaps(normalizedJsMap, rawHbcMap, {
        file: item.hbcRel,
        debugId: item.debugId,
      });
    } else if (rawHbcMap) {
      finalMap = {
        ...rawHbcMap,
        version: 3,
        file: item.hbcRel,
        debugId: item.debugId,
      };
    } else if (normalizedJsMap) {
      finalMap = {
        ...normalizedJsMap,
        file: item.hbcRel,
        debugId: item.debugId,
      };
    } else {
      finalMap = {
        version: 3,
        file: item.hbcRel,
        sources: [item.sourceUrl],
        names: [],
        mappings: '',
        debugId: item.debugId,
      };
    }

    const mapRel = `${item.hbcRel}.map`;
    const mapDest = join(options.symbolsDir, mapRel);
    mkdirSync(dirname(mapDest), { recursive: true });
    writeFileSync(mapDest, JSON.stringify(finalMap) + '\n');

    manifest.bundles[item.hbcRel] = {
      map: mapRel,
      debugId: item.debugId,
      sha256: item.hbcSha256,
      sourceUrl: item.sourceUrl,
      sources: finalMap.sources.length,
      hasHermesOffsets: Boolean(finalMap.x_hermes_function_offsets),
    };
  }

  writeFileSync(join(options.symbolsDir, 'symbols.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}
