// Offline binary `.baked` snapshot inspector, diagnostics, and report formatter.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import {
  BAKED_FLAG_LIGHT_ONLY,
  BakedDecodeError,
  CUSTOM_TYPE,
  computeHbcIdentity,
  decodeBaked,
  type BakedDecoded,
  type BakedDecodedNode,
  type BakedParamOccurrence,
} from '@bake-native/core/host';
import { sha256 } from './native-chunks.ts';
import { formatBakedText, formatBytes, formatStyleValue, truncateInline } from './baked-style-format.ts';

export type DiagnosticSeverity = 'error' | 'warning';

export interface BakedDiagnostic {
  severity: DiagnosticSeverity;
  code: string;
  message: string;
  nodeIndex?: number;
}

export interface BakedPairingInfo {
  hbcPath: string | null;
  hbcIdentityHex: string | null;
  hbcMatched: boolean | null;
  manifestPath: string | null;
  manifestMatched: boolean | null;
}

export interface BakedFileReport {
  kind: 'file';
  file: string;
  ok: boolean;
  valid: boolean;
  bytes: number;
  sha256: string;
  error?: { code: number; variant: string; message: string };
  header?: Omit<BakedDecoded['header'], 'hbcIdentity'>;
  sections?: BakedDecoded['sections'];
  stats?: {
    nodeCount: number;
    maxDepth: number;
    tagCounts: Record<string, number>;
    cssRulesApprox: number;
  };
  pairing: BakedPairingInfo;
  params: BakedParamOccurrence[];
  diagnostics: BakedDiagnostic[];
  decoded?: BakedDecoded;
}

export interface BundleScreenRow {
  screen: string;
  file: string | null;
  isDefault: boolean;
  baked: boolean;
  prefetch?: Array<{ method: string; url: string }>;
  report?: BakedFileReport;
  missing?: boolean;
}

export interface BakedBundleReport {
  kind: 'bundle';
  dir: string;
  target: string | null;
  defaultScreen: string | null;
  hbcPath: string | null;
  hbcIdentityHex: string | null;
  ok: boolean;
  screens: BundleScreenRow[];
  diagnostics: BakedDiagnostic[];
}

export interface BakedMultiBundleReport {
  kind: 'multi-bundle';
  dir: string;
  ok: boolean;
  bundles: BakedBundleReport[];
}

export type BakedInspectReport = BakedFileReport | BakedBundleReport | BakedMultiBundleReport;

export interface AnalyzeContext {
  fileLabel?: string;
  hbcPath?: string | null;
  expectedHbcIdentity?: bigint | null;
  manifestPath?: string | null;
  manifestFiles?: Record<string, string> | null;
  manifestRelKey?: string | null;
}

export interface InspectBakedOptions {
  node?: number | null;
  styles?: boolean;
  attrs?: boolean;
  css?: boolean;
  depth?: number | null;
  filter?: string | null;
  hbc?: string | null;
  check?: boolean;
  strict?: boolean;
  json?: boolean;
}

const JSON_PAYLOAD_TYPES = new Set([CUSTOM_TYPE.SwiftUi, CUSTOM_TYPE.Header, CUSTOM_TYPE.TabBar]);
const KEY_ATTRS = ['testid', 'id', 'role', 'aria-label', 'name', 'href', 'type', 'placeholder'];

function formatHbcHex(id: bigint): string {
  return '0x' + id.toString(16).padStart(16, '0');
}

function computeTreeStats(nodes: BakedDecodedNode[], roots: BakedDecodedNode[], css: string) {
  const tagCounts: Record<string, number> = {};
  for (const n of nodes) {
    tagCounts[n.tag] = (tagCounts[n.tag] ?? 0) + 1;
  }
  const measureDepth = (list: BakedDecodedNode[], depth: number): number => {
    let max = depth;
    for (const n of list) {
      const childMax = n.children.length ? measureDepth(n.children, depth + 1) : depth + 1;
      if (childMax > max) max = childMax;
    }
    return max;
  };
  const cssRulesApprox = css ? (css.match(/\{/g) ?? []).length : 0;
  return {
    nodeCount: nodes.length,
    maxDepth: roots.length ? measureDepth(roots, 0) : 0,
    tagCounts,
    cssRulesApprox,
  };
}

function isLocalAssetPath(src: string): boolean {
  if (!src) return false;
  if (/^(?:https?:|data:|file:|blob:|asset:|res:|sf:)/i.test(src)) return false;
  if (src.includes('\u001E')) return false;
  return true;
}

export function analyzeBakedBuffer(bytes: Uint8Array, ctx: AnalyzeContext = {}): BakedFileReport {
  const file = ctx.fileLabel ?? '<buffer>';
  const hash = sha256(bytes);
  const pairing: BakedPairingInfo = {
    hbcPath: ctx.hbcPath ?? null,
    hbcIdentityHex: ctx.expectedHbcIdentity != null ? formatHbcHex(ctx.expectedHbcIdentity) : null,
    hbcMatched: null,
    manifestPath: ctx.manifestPath ?? null,
    manifestMatched: null,
  };
  const diagnostics: BakedDiagnostic[] = [];

  if (ctx.manifestFiles && ctx.manifestRelKey) {
    const expectedHash = ctx.manifestFiles[ctx.manifestRelKey];
    if (expectedHash === undefined) {
      pairing.manifestMatched = false;
      diagnostics.push({
        severity: 'warning',
        code: 'unlisted-in-manifest',
        message: `${ctx.manifestRelKey} is not listed in manifest.json files`,
      });
    } else if (expectedHash !== hash) {
      pairing.manifestMatched = false;
      diagnostics.push({
        severity: 'error',
        code: 'manifest-hash-mismatch',
        message: `SHA-256 mismatch against manifest.json for ${ctx.manifestRelKey}`,
      });
    } else {
      pairing.manifestMatched = true;
    }
  }

  let decoded: BakedDecoded;
  try {
    decoded = decodeBaked(bytes);
  } catch (err) {
    if (err instanceof BakedDecodeError) {
      diagnostics.push({
        severity: 'error',
        code: err.variant,
        message: err.message,
      });
      return {
        kind: 'file',
        file,
        ok: false,
        valid: false,
        bytes: bytes.byteLength,
        sha256: hash,
        error: { code: err.code, variant: err.variant, message: err.message },
        pairing,
        params: [],
        diagnostics,
      };
    }
    throw err;
  }

  if (ctx.expectedHbcIdentity != null && ctx.expectedHbcIdentity !== 0n) {
    if (decoded.header.hbcIdentity === ctx.expectedHbcIdentity) {
      pairing.hbcMatched = true;
    } else {
      pairing.hbcMatched = false;
      diagnostics.push({
        severity: 'error',
        code: 'HbcMismatch',
        message: `hbc_identity ${decoded.header.hbcIdentityHex} does not match app.hbc ${formatHbcHex(ctx.expectedHbcIdentity)}`,
      });
    }
  } else if (decoded.header.hbcIdentity === 0n) {
    diagnostics.push({
      severity: 'warning',
      code: 'hbc-identity-zero',
      message: 'hbc_identity is 0 (not paired to a specific app.hbc)',
    });
  }

  if (decoded.nodes.length === 0) {
    diagnostics.push({
      severity: 'warning',
      code: 'empty-tree',
      message: 'snapshot contains 0 nodes (first screen will be blank)',
    });
  }

  let hasClasses = false;
  for (const node of decoded.nodes) {
    if (node.classList.length > 0) hasClasses = true;
    if (node.tag === 'Custom' && JSON_PAYLOAD_TYPES.has(node.customTypeId) && node.payload) {
      try {
        JSON.parse(node.payload);
      } catch {
        diagnostics.push({
          severity: 'warning',
          code: 'invalid-payload-json',
          nodeIndex: node.index,
          message: `#${node.index} ${node.tag} payload is not valid JSON`,
        });
      }
    }
    if (node.tag === 'Image' && node.payload && ctx.manifestFiles && isLocalAssetPath(node.payload)) {
      const normalized = node.payload.replace(/^\.?\//, '');
      if (!(normalized in ctx.manifestFiles) && !(`assets/${normalized}` in ctx.manifestFiles)) {
        diagnostics.push({
          severity: 'warning',
          code: 'missing-image-asset',
          nodeIndex: node.index,
          message: `#${node.index} ${node.tag} references "${node.payload}" which is absent from manifest.json`,
        });
      }
    }
  }

  if (hasClasses && decoded.header.cssLen === 0) {
    diagnostics.push({
      severity: 'warning',
      code: 'missing-css',
      message: 'nodes use className selectors but embedded CSS is empty (0 B)',
    });
  }

  for (const p of decoded.params) {
    if (p.fallback === '') {
      diagnostics.push({
        severity: 'warning',
        code: 'empty-param-fallback',
        nodeIndex: p.nodeIndex,
        message: `#${p.nodeIndex} (${p.field}) uses param "${p.key}" with an empty fallback`,
      });
    }
  }

  const { hbcIdentity: _ignoreBigInt, ...serializableHeader } = decoded.header;
  const hasError = diagnostics.some((d) => d.severity === 'error');
  return {
    kind: 'file',
    file,
    ok: !hasError,
    valid: true,
    bytes: bytes.byteLength,
    sha256: hash,
    header: serializableHeader,
    sections: decoded.sections,
    stats: computeTreeStats(decoded.nodes, decoded.roots, decoded.css),
    pairing,
    params: decoded.params,
    diagnostics,
    decoded,
  };
}

function findBundleDirForFile(absFile: string): string | null {
  const dir = dirname(absFile);
  if (existsSync(join(dir, 'manifest.json')) || existsSync(join(dir, 'app.hbc'))) return dir;
  const parent = dirname(dir);
  if (parent !== dir && (existsSync(join(parent, 'manifest.json')) || existsSync(join(parent, 'app.hbc')))) {
    return parent;
  }
  return null;
}

function readJsonSafe(filePath: string): any | null {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function readHbcIdentity(hbcPath: string | null): bigint | null {
  if (!hbcPath || !existsSync(hbcPath)) return null;
  return computeHbcIdentity(readFileSync(hbcPath));
}

function displayPath(abs: string): string {
  return (relative(process.cwd(), abs) || abs).replace(/\\/g, '/');
}

function inspectBundleDir(absDir: string, hbcOverride?: string | null): BakedBundleReport {
  const manifestPath = existsSync(join(absDir, 'manifest.json')) ? join(absDir, 'manifest.json') : null;
  const manifest = manifestPath ? readJsonSafe(manifestPath) : null;
  const hbcPath = hbcOverride
    ? resolve(hbcOverride)
    : existsSync(join(absDir, 'app.hbc'))
      ? join(absDir, 'app.hbc')
      : null;
  const expectedHbcIdentity = readHbcIdentity(hbcPath);
  const manifestFiles: Record<string, string> | null =
    manifest?.files && typeof manifest.files === 'object' ? manifest.files : null;

  const diagnostics: BakedDiagnostic[] = [];
  const screens: BundleScreenRow[] = [];

  const analyzeRel = (relFile: string): BakedFileReport | null => {
    const absFile = join(absDir, relFile);
    if (!existsSync(absFile)) return null;
    return analyzeBakedBuffer(readFileSync(absFile), {
      fileLabel: relFile.replace(/\\/g, '/'),
      hbcPath: hbcPath ? displayPath(hbcPath) : null,
      expectedHbcIdentity,
      manifestPath: manifestPath ? displayPath(manifestPath) : null,
      manifestFiles,
      manifestRelKey: relFile.replace(/\\/g, '/'),
    });
  };

  if (manifest) {
    const seenFiles = new Set<string>();
    const defaultScreen = typeof manifest.defaultScreen === 'string' ? manifest.defaultScreen : null;
    if (manifest.frame?.file) {
      const rel = String(manifest.frame.file);
      seenFiles.add(rel);
      const rep = analyzeRel(rel);
      const rawFramePrefetch = Array.isArray(manifest.frame?.prefetch)
        ? manifest.frame.prefetch
        : Array.isArray(manifest.prefetch)
          ? manifest.prefetch
          : undefined;
      const framePrefetch = rawFramePrefetch
        ? rawFramePrefetch
            .filter((p: any) => p && typeof p.url === 'string')
            .map((p: any) => ({ method: String(p.method || 'GET'), url: String(p.url) }))
        : undefined;
      if (rep) {
        screens.push({
          screen: defaultScreen ? `default (${defaultScreen})` : 'default',
          file: rel,
          isDefault: true,
          baked: true,
          ...(framePrefetch?.length ? { prefetch: framePrefetch } : {}),
          report: rep,
        });
      } else {
        diagnostics.push({
          severity: 'error',
          code: 'missing-baked-file',
          message: `declared frame "${rel}" not found`,
        });
        screens.push({
          screen: defaultScreen ? `default (${defaultScreen})` : 'default',
          file: rel,
          isDefault: true,
          baked: true,
          missing: true,
        });
      }
    }
    if (manifest.screens && typeof manifest.screens === 'object') {
      for (const [name, entry] of Object.entries<any>(manifest.screens)) {
        const isDef = name === defaultScreen;
        if (entry?.baked === false) {
          screens.push({ screen: name, file: null, isDefault: isDef, baked: false });
          continue;
        }
        const rel = typeof entry?.file === 'string' ? entry.file : null;
        if (!rel) continue;
        seenFiles.add(rel);
        const rep = analyzeRel(rel);
        const prefetch = Array.isArray(entry?.prefetch)
          ? entry.prefetch
              .filter((p: any) => p && typeof p.url === 'string')
              .map((p: any) => ({ method: String(p.method || 'GET'), url: String(p.url) }))
          : undefined;
        if (rep) {
          screens.push({
            screen: name,
            file: rel,
            isDefault: isDef,
            baked: true,
            ...(prefetch?.length ? { prefetch } : {}),
            report: rep,
          });
        } else {
          diagnostics.push({
            severity: 'error',
            code: 'missing-baked-file',
            message: `declared screen "${name}" file "${rel}" not found`,
          });
          screens.push({ screen: name, file: rel, isDefault: isDef, baked: true, missing: true });
        }
      }
    }
    if (manifest.notFound?.file) {
      const rel = String(manifest.notFound.file);
      seenFiles.add(rel);
      const rep = analyzeRel(rel);
      if (rep) {
        screens.push({ screen: '__notFound', file: rel, isDefault: false, baked: true, report: rep });
      } else {
        diagnostics.push({
          severity: 'error',
          code: 'missing-baked-file',
          message: `declared notFound "${rel}" not found`,
        });
        screens.push({ screen: '__notFound', file: rel, isDefault: false, baked: true, missing: true });
      }
    }
    // Also discover any stray .baked files under dir / dir/frames
    for (const candidate of collectBakedFiles(absDir)) {
      if (seenFiles.has(candidate)) continue;
      const rep = analyzeRel(candidate);
      if (rep) screens.push({ screen: candidate, file: candidate, isDefault: false, baked: true, report: rep });
    }
  } else {
    for (const rel of collectBakedFiles(absDir)) {
      const rep = analyzeRel(rel);
      if (rep) {
        screens.push({
          screen: rel === 'frame.baked' ? 'default' : rel,
          file: rel,
          isDefault: rel === 'frame.baked',
          baked: true,
          report: rep,
        });
      }
    }
  }

  if (screens.length === 0) {
    diagnostics.push({
      severity: 'warning',
      code: 'no-baked-files',
      message: `no .baked files found in ${displayPath(absDir)}`,
    });
  }

  const allOk =
    !diagnostics.some((d) => d.severity === 'error') && screens.every((s) => !s.missing && (!s.report || s.report.ok));

  return {
    kind: 'bundle',
    dir: displayPath(absDir),
    target:
      typeof manifest?.target === 'string'
        ? manifest.target
        : typeof manifest?.frame?.target === 'string'
          ? manifest.frame.target
          : null,
    defaultScreen: typeof manifest?.defaultScreen === 'string' ? manifest.defaultScreen : null,
    hbcPath: hbcPath ? displayPath(hbcPath) : null,
    hbcIdentityHex: expectedHbcIdentity != null ? formatHbcHex(expectedHbcIdentity) : null,
    ok: allOk,
    screens,
    diagnostics,
  };
}

function collectBakedFiles(absDir: string): string[] {
  const out: string[] = [];
  if (existsSync(join(absDir, 'frame.baked'))) out.push('frame.baked');
  for (const name of readdirSync(absDir).sort()) {
    if (name !== 'frame.baked' && name.endsWith('.baked')) out.push(name);
  }
  const framesDir = join(absDir, 'frames');
  if (existsSync(framesDir) && statSync(framesDir).isDirectory()) {
    for (const name of readdirSync(framesDir).sort()) {
      if (name.endsWith('.baked')) out.push(`frames/${name}`);
    }
  }
  return out;
}

function isBundleDir(absDir: string): boolean {
  return (
    existsSync(join(absDir, 'frame.baked')) ||
    existsSync(join(absDir, 'manifest.json')) ||
    existsSync(join(absDir, 'frames')) ||
    readdirSync(absDir).some((n) => n.endsWith('.baked'))
  );
}

export function inspectBakedPath(targetPath: string, opts: Pick<InspectBakedOptions, 'hbc'> = {}): BakedInspectReport {
  const abs = resolve(targetPath);
  if (!existsSync(abs)) {
    throw new Error(`path not found: ${targetPath}`);
  }
  const st = statSync(abs);
  if (st.isFile()) {
    const bundleDir = findBundleDirForFile(abs);
    const manifestPath =
      bundleDir && existsSync(join(bundleDir, 'manifest.json')) ? join(bundleDir, 'manifest.json') : null;
    const manifest = manifestPath ? readJsonSafe(manifestPath) : null;
    const manifestFiles = manifest?.files && typeof manifest.files === 'object' ? manifest.files : null;
    const hbcPath = opts.hbc
      ? resolve(opts.hbc)
      : bundleDir && existsSync(join(bundleDir, 'app.hbc'))
        ? join(bundleDir, 'app.hbc')
        : null;
    if (opts.hbc && !existsSync(resolve(opts.hbc))) {
      throw new Error(`hbc file not found: ${opts.hbc}`);
    }
    const manifestRelKey = bundleDir ? relative(bundleDir, abs).replace(/\\/g, '/') : null;
    return analyzeBakedBuffer(readFileSync(abs), {
      fileLabel: displayPath(abs),
      hbcPath: hbcPath ? displayPath(hbcPath) : null,
      expectedHbcIdentity: readHbcIdentity(hbcPath),
      manifestPath: manifestPath ? displayPath(manifestPath) : null,
      manifestFiles,
      manifestRelKey,
    });
  }

  if (isBundleDir(abs)) {
    return inspectBundleDir(abs, opts.hbc);
  }

  // Parent directory (e.g., `dist/`) containing per-target bundle subdirectories (`ios`, `android`, `mac`, ...)
  const bundles: BakedBundleReport[] = [];
  for (const name of readdirSync(abs).sort()) {
    const child = join(abs, name);
    try {
      if (!statSync(child).isDirectory()) continue;
    } catch {
      continue;
    }
    if (isBundleDir(child)) {
      bundles.push(inspectBundleDir(child, opts.hbc));
    }
  }
  if (bundles.length === 1) return bundles[0];
  if (bundles.length > 1) {
    return {
      kind: 'multi-bundle',
      dir: displayPath(abs),
      ok: bundles.every((b) => b.ok),
      bundles,
    };
  }
  return inspectBundleDir(abs, opts.hbc);
}

export function reportHasFailures(report: BakedInspectReport, strict = false): boolean {
  const checkDiags = (diags: BakedDiagnostic[]) =>
    diags.some((d) => d.severity === 'error' || (strict && d.severity === 'warning'));
  if (report.kind === 'file') return !report.valid || checkDiags(report.diagnostics);
  if (report.kind === 'bundle') {
    if (checkDiags(report.diagnostics)) return true;
    return report.screens.some((s) => s.missing || (s.report && reportHasFailures(s.report, strict)));
  }
  return report.bundles.some((b) => reportHasFailures(b, strict));
}

function nodeMatchesFilter(node: BakedDecodedNode, q: string): boolean {
  if (node.tag.toLowerCase().includes(q)) return true;
  if (node.className.toLowerCase().includes(q)) return true;
  if (node.text && formatBakedText(node.text).toLowerCase().includes(q)) return true;
  if (node.payload && formatBakedText(node.payload).toLowerCase().includes(q)) return true;
  for (const [k, v] of Object.entries(node.attrs)) {
    if (k.toLowerCase().includes(q) || v.toLowerCase().includes(q)) return true;
  }
  return false;
}

function subtreeMatchesFilter(node: BakedDecodedNode, q: string): boolean {
  if (nodeMatchesFilter(node, q)) return true;
  return node.children.some((c) => subtreeMatchesFilter(c, q));
}

function summarizeNodeLine(node: BakedDecodedNode, opts: InspectBakedOptions): string {
  const parts: string[] = [`#${node.index}`, node.tag];
  if (node.customTypeId) parts.push(`type=${node.customTypeId}`);
  if (node.classList.length > 0) {
    const shown = node.classList.slice(0, 4).join('.');
    const extra = node.classList.length > 4 ? ` +${node.classList.length - 4}` : '';
    parts.push(`.${shown}${extra}`);
  }
  if (node.handlerNames.length > 0) {
    parts.push(`[${node.handlerNames.join(', ')}]`);
  }
  if (node.text) {
    parts.push(`"${truncateInline(formatBakedText(node.text), 48)}"`);
  }
  if (node.payload) {
    const key = node.tag === 'Image' ? 'src' : 'payload';
    parts.push(`${key}="${truncateInline(formatBakedText(node.payload), 44)}"`);
  }
  if (node.floats.length > 0) {
    parts.push(`floats(${node.floats.length})`);
  }
  const attrEntries = Object.entries(node.attrs);
  if (opts.attrs) {
    for (const [k, v] of attrEntries) {
      parts.push(`${k}="${truncateInline(formatBakedText(v), 32)}"`);
    }
  } else {
    for (const k of KEY_ATTRS) {
      if (k in node.attrs) {
        parts.push(`${k}="${truncateInline(formatBakedText(node.attrs[k]), 32)}"`);
      }
    }
  }
  if (opts.styles && node.styles.length > 0) {
    const styleStr = node.styles.map((s) => `${s.name}:${formatStyleValue(s)}`).join('; ');
    parts.push(`{ ${styleStr} }`);
  }
  return parts.join(' ');
}

function renderTreeLines(
  roots: BakedDecodedNode[],
  opts: InspectBakedOptions,
): { lines: string[]; matchedCount: number } {
  const lines: string[] = [];
  const q = opts.filter ? opts.filter.toLowerCase() : null;
  const maxDepth = opts.depth ?? Infinity;
  let matchedCount = 0;

  const visit = (list: BakedDecodedNode[], prefix: string, depth: number) => {
    const visible = q ? list.filter((n) => subtreeMatchesFilter(n, q)) : list;
    for (let i = 0; i < visible.length; i++) {
      const node = visible[i];
      const isLast = i === visible.length - 1;
      const branch = depth === 0 ? '' : isLast ? '└─ ' : '├─ ';
      const isDirectMatch = !q || nodeMatchesFilter(node, q);
      if (isDirectMatch) matchedCount++;
      const marker = q && isDirectMatch ? '* ' : '';
      lines.push(`  ${prefix}${branch}${marker}${summarizeNodeLine(node, opts)}`);
      if (node.children.length > 0) {
        const nextPrefix = depth === 0 ? '' : prefix + (isLast ? '   ' : '│  ');
        if (depth + 1 >= maxDepth) {
          lines.push(`  ${nextPrefix}└─ … (${node.children.length} children)`);
        } else {
          visit(node.children, nextPrefix, depth + 1);
        }
      }
    }
  };

  visit(roots, '', 0);
  return { lines, matchedCount };
}

function renderSingleNode(decoded: BakedDecoded, nodeIndex: number): string[] {
  const node = decoded.nodes[nodeIndex];
  if (!node) {
    throw new Error(`node #${nodeIndex} out of range (0..${Math.max(0, decoded.nodes.length - 1)})`);
  }
  const lines: string[] = [];
  lines.push(
    `Node #${node.index} <${node.tag}> (kind=${node.kind}, parent=${node.parent === null ? 'root' : `#${node.parent}`}, children=${node.children.length})`,
  );
  if (node.customTypeId) lines.push(`  customTypeId: ${node.customTypeId}`);
  if (node.className) lines.push(`  className:    ${formatBakedText(node.className)}`);
  if (node.text !== null) lines.push(`  text:         ${JSON.stringify(formatBakedText(node.text))}`);
  if (node.payload !== null) lines.push(`  payload:      ${formatBakedText(node.payload)}`);
  if (node.handlerNames.length > 0) {
    lines.push(`  handlers:     ${node.handlerNames.join(', ')} (0x${node.handlers.toString(16)})`);
  }
  if (node.floats.length > 0) {
    lines.push(
      `  floats (${node.floats.length}): ${node.floats.slice(0, 16).join(', ')}${node.floats.length > 16 ? ', …' : ''}`,
    );
  }
  const attrEntries = Object.entries(node.attrs);
  if (attrEntries.length > 0) {
    lines.push(`  attrs (${attrEntries.length}):`);
    for (const [k, v] of attrEntries) {
      lines.push(`    ${k}: ${JSON.stringify(formatBakedText(v))}`);
    }
  }
  if (node.styles.length > 0) {
    lines.push(`  styles (${node.styles.length}):`);
    for (const s of node.styles) {
      lines.push(`    ${s.name}: ${formatStyleValue(s)}`);
    }
  }
  if (node.children.length > 0) {
    lines.push(`  children:     ${node.children.map((c) => `#${c.index} ${c.tag}`).join(', ')}`);
  }
  return lines;
}

export function formatFileReport(report: BakedFileReport, opts: InspectBakedOptions = {}): string {
  const lines: string[] = [];
  if (!report.valid || !report.header || !report.sections || !report.stats || !report.decoded) {
    lines.push(`${report.file}  (${formatBytes(report.bytes)})`);
    lines.push(
      `  Status:   ✗ invalid (${report.error?.variant ?? 'Error'}: ${report.error?.message ?? 'decode failed'})`,
    );
    for (const d of report.diagnostics) {
      lines.push(`  ${d.severity === 'error' ? '✗' : '!'} [${d.code}] ${d.message}`);
    }
    return lines.join('\n');
  }

  const h = report.header;
  const s = report.sections;
  lines.push(
    `${report.file}  (${formatBytes(h.totalBytes)} · binary .baked format ${h.version} · style ${h.styleSchema} · kind ${h.kindTable})`,
  );

  const pairingNotes: string[] = [];
  if (report.pairing.hbcMatched === true) pairingNotes.push(`app.hbc ${h.hbcIdentityHex} matched`);
  else if (report.pairing.hbcMatched === false) pairingNotes.push(`app.hbc MISMATCH`);
  else pairingNotes.push(`hbc ${h.hbcIdentityHex}`);
  if (report.pairing.manifestMatched === true) pairingNotes.push('manifest sha256 ok');
  else if (report.pairing.manifestMatched === false) pairingNotes.push('manifest MISMATCH');

  const statusSymbol = report.ok ? '✓' : '✗';
  lines.push(`  Status:   ${statusSymbol} ${report.ok ? 'valid' : 'errors found'} (${pairingNotes.join(', ')})`);
  lines.push(`  Viewport: ${h.refWidth} × ${h.refHeight}${h.flags & BAKED_FLAG_LIGHT_ONLY ? ' · light mode only' : ''}`);

  const secParts = [
    `nodes ${s.nodes.count} (${formatBytes(s.nodes.bytes)})`,
    `styles ${s.styles.count} (${formatBytes(s.styles.bytes)})`,
    ...(s.floats.count ? [`floats ${s.floats.count} (${formatBytes(s.floats.bytes)})`] : []),
    `strings ${formatBytes(s.strings.bytes)}`,
    `css ${formatBytes(s.css.bytes)}${report.stats.cssRulesApprox ? ` (~${report.stats.cssRulesApprox} rules)` : ''}`,
    ...(s.attrs.count ? [`attrs ${s.attrs.count} (${formatBytes(s.attrs.bytes)})`] : []),
  ];
  lines.push(`  Sections: ${secParts.join(' · ')}`);

  if (report.params.length > 0) {
    const uniq = new Map<string, string>();
    for (const p of report.params) if (!uniq.has(p.key)) uniq.set(p.key, p.fallback);
    const paramSummary = [...uniq.entries()].map(([k, fb]) => `${k} (fallback: ${JSON.stringify(fb)})`).join(', ');
    lines.push(`  Params:   ${paramSummary}`);
  }

  if (opts.node != null) {
    lines.push('');
    lines.push(...renderSingleNode(report.decoded, opts.node));
  } else {
    lines.push('');
    const { lines: treeLines, matchedCount } = renderTreeLines(report.decoded.roots, opts);
    const filterNote = opts.filter ? `, filter="${opts.filter}" → ${matchedCount} matches` : '';
    lines.push(`Tree (${report.stats.nodeCount} nodes, depth ${report.stats.maxDepth}${filterNote}):`);
    if (treeLines.length === 0) {
      lines.push(opts.filter ? `  (no nodes matching "${opts.filter}")` : '  (empty)');
    } else {
      lines.push(...treeLines);
    }
  }

  if (opts.css) {
    lines.push('');
    lines.push(`Embedded CSS (${formatBytes(s.css.bytes)}):`);
    lines.push(report.decoded.css || '(empty)');
  }

  if (report.diagnostics.length > 0) {
    lines.push('');
    lines.push('Checks:');
    for (const d of report.diagnostics) {
      lines.push(`  ${d.severity === 'error' ? '✗' : '!'} [${d.code}] ${d.message}`);
    }
  }

  return lines.join('\n');
}

function formatBundleReport(bundle: BakedBundleReport): string {
  const lines: string[] = [];
  const meta = [
    bundle.target ? `target: ${bundle.target}` : null,
    bundle.hbcIdentityHex ? `hbc: ${bundle.hbcIdentityHex}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  lines.push(`${bundle.dir}${meta ? `  (${meta})` : ''}`);

  for (const row of bundle.screens) {
    if (!row.baked) {
      lines.push(`  - ${row.screen.padEnd(26)} dynamic (bake: false)`);
      continue;
    }
    if (row.missing || !row.report) {
      lines.push(`  ✗ ${row.screen.padEnd(26)} MISSING (${row.file ?? ''})`);
      continue;
    }
    const r = row.report;
    const errs = r.diagnostics.filter((d) => d.severity === 'error');
    const warns = r.diagnostics.filter((d) => d.severity === 'warning');
    const icon = r.ok ? (warns.length ? '!' : '✓') : '✗';
    const label = row.file ?? row.screen;
    if (!r.valid || !r.sections || !r.stats) {
      lines.push(`  ✗ ${label.padEnd(26)} INVALID (${r.error?.variant ?? 'Error'})`);
      continue;
    }
    const diagText =
      errs.length > 0
        ? `${errs.length} error(s): ${errs.map((e) => e.code).join(', ')}`
        : warns.length > 0
          ? `${warns.length} warning(s): ${warns.map((w) => w.code).join(', ')}`
          : 'ok';
    const prefetchText = row.prefetch?.length ? `  prefetch ${row.prefetch.length}` : '';
    lines.push(
      `  ${icon} ${label.padEnd(26)} ${formatBytes(r.bytes).padStart(8)}  ${String(r.stats.nodeCount).padStart(4)} nodes  css ${formatBytes(r.sections.css.bytes).padStart(7)}${prefetchText}  ${diagText}`,
    );
  }

  if (bundle.diagnostics.length > 0) {
    lines.push('');
    for (const d of bundle.diagnostics) {
      lines.push(`  ${d.severity === 'error' ? '✗' : '!'} [${d.code}] ${d.message}`);
    }
  }
  return lines.join('\n');
}

export function formatBakedReport(report: BakedInspectReport, opts: InspectBakedOptions = {}): string {
  if (report.kind === 'file') return formatFileReport(report, opts);
  if (report.kind === 'bundle') return formatBundleReport(report);
  return report.bundles.map((b) => formatBundleReport(b)).join('\n\n');
}

export function serializeBakedReport(report: BakedInspectReport, opts: InspectBakedOptions = {}): unknown {
  const stripDecoded = (r: BakedFileReport) => {
    const { decoded, ...rest } = r;
    if (!decoded) return rest;
    const formatNode = (n: BakedDecodedNode): any => ({
      index: n.index,
      tag: n.tag,
      ...(n.customTypeId ? { customTypeId: n.customTypeId } : {}),
      ...(n.classList.length ? { classList: n.classList } : {}),
      ...(n.handlerNames.length ? { handlers: n.handlerNames } : {}),
      ...(n.text !== null ? { text: formatBakedText(n.text) } : {}),
      ...(n.payload !== null ? { payload: formatBakedText(n.payload) } : {}),
      ...(n.floats.length ? { floats: n.floats } : {}),
      ...(Object.keys(n.attrs).length ? { attrs: n.attrs } : {}),
      ...(n.styles.length
        ? {
            styles: Object.fromEntries(n.styles.map((s) => [s.name, formatStyleValue(s)])),
          }
        : {}),
      ...(n.children.length ? { children: n.children.map(formatNode) } : {}),
    });
    if (opts.node != null) {
      const target = decoded.nodes[opts.node];
      if (!target) throw new Error(`node #${opts.node} out of range (0..${Math.max(0, decoded.nodes.length - 1)})`);
      return { ...rest, node: formatNode(target), ...(opts.css ? { css: decoded.css } : {}) };
    }
    return {
      ...rest,
      tree: decoded.roots.map(formatNode),
      ...(opts.css ? { css: decoded.css } : {}),
    };
  };

  if (report.kind === 'file') return stripDecoded(report);
  if (report.kind === 'bundle') {
    return {
      ...report,
      screens: report.screens.map((s) => ({
        ...s,
        ...(s.report ? { report: stripDecoded(s.report) } : {}),
      })),
    };
  }
  return {
    ...report,
    bundles: report.bundles.map((b) => serializeBakedReport(b, opts)),
  };
}
