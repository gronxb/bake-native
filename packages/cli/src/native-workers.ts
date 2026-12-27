import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, relative, resolve } from 'node:path';
import { buildWorkerBundle } from '@bake-native/bundler-vite';
import {
  deadBranches,
  freeReferences,
  globalMemberIssues,
  intlMessage,
  intlUses,
  SUPPORT,
  regexpFlagIssues,
  timerStringIssues,
  unresolvedImportIssues,
} from '@bake-native/compiler';
import { sha256 } from './native-chunks.ts';
import type { BuildFinding } from './build-checks.ts';

function realpathOr(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export interface DiscoveredWorker {
  placeholder: string;
  entryPath: string;
  stem: string;
  /** Source location of the first reference, for diagnostics if the worker fails to bundle. */
  refFile: string;
  refLine: number;
  refColumn: number;
}

export interface CompiledWorkerChunk {
  placeholder: string;
  code: string;
  jsRel: string;
  hbcRel: string;
  sourceUrl?: string;
  sourceMap?: any;
  chunkFileName?: string;
  entryPath: string;
  isWorker: true;
}

const WORKER_EXTS = ['', '.ts', '.mts', '.js', '.mjs', '.tsx', '.jsx'];

const WORKER_RUNTIME_GLOBALS = new Set<string>([
  ...(SUPPORT.globals?.hermes ?? []),
  'self',
  'name',
  'postMessage',
  'close',
  'onmessage',
  'onmessageerror',
  'onerror',
  'addEventListener',
  'removeEventListener',
  'dispatchEvent',
  'setTimeout',
  'setInterval',
  'clearTimeout',
  'clearInterval',
  'queueMicrotask',
  'performance',
  'crypto',
  'URL',
  'URLSearchParams',
  'DOMException',
  'Intl',
  'console',
]);

const WORKER_PREFIXES: string[] = [...(SUPPORT.globals?.runtimePrefixes ?? ['__bake', '__BAKE', '__host']), '__bn'];

function lineColAt(source: string, offset: number): { line: number; column: number } {
  const before = source.slice(0, Math.max(0, offset));
  const lines = before.split('\n');
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

function stringLiteral(node: any): string | undefined {
  if (!node) return undefined;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions?.length === 0 && node.quasis?.length === 1) {
    return node.quasis[0].value?.cooked;
  }
  return undefined;
}

function isImportMetaUrl(node: any): boolean {
  if (!node || node.type !== 'MemberExpression' || node.computed) return false;
  if (node.property?.type !== 'Identifier' || node.property.name !== 'url') return false;
  const obj = node.object;
  return obj?.type === 'MetaProperty' && obj.meta?.name === 'import' && obj.property?.name === 'meta';
}

function resolveWorkerEntry(importerFile: string, specifier: string): string | null {
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return null;
  const base = resolve(dirname(importerFile), specifier);
  for (const ext of WORKER_EXTS) {
    const candidate = base + ext;
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return realpathOr(candidate);
    }
  }
  // Support TypeScript NodeNext-style `.js` specifier pointing at `.ts` source
  if (specifier.endsWith('.js') || specifier.endsWith('.mjs')) {
    const stem = base.slice(0, -extname(base).length);
    for (const ext of ['.ts', '.mts', '.tsx']) {
      const candidate = stem + ext;
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        return realpathOr(candidate);
      }
    }
  }
  return null;
}

function sanitizeWorkerStem(entryPath: string): string {
  const raw = basename(entryPath, extname(entryPath)).replace(/[^a-zA-Z0-9_-]/g, '_');
  return raw || 'worker';
}

function walkAst(node: any, visit: (n: any, parent: any) => void, parent: any = null): void {
  if (!node || typeof node !== 'object') return;
  visit(node, parent);
  for (const val of Object.values(node)) {
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item === 'object' && typeof item.type === 'string') {
          walkAst(item, visit, node);
        }
      }
    } else if (val && typeof val === 'object' && typeof (val as any).type === 'string') {
      walkAst(val, visit, node);
    }
  }
}

/** Returns true if `callee` is an unshadowed `Worker` identifier or `globalThis.Worker` member. */
function isUnshadowedWorkerCallee(callee: any, unshadowed: Set<any>): boolean {
  if (!callee) return false;
  if (unshadowed.has(callee)) return true;
  if (callee.type === 'MemberExpression' && unshadowed.has(callee.property)) return true;
  return false;
}
function unshadowedWorkerCalleeNodes(ast: any): Set<any> {
  const nodes = new Set<any>();
  for (const ref of freeReferences(ast)) {
    if (ref.name === 'Worker' && ref.node) {
      nodes.add(ref.node);
    }
  }
  return nodes;
}

/**
 * Pure AST pass on JS (already transformed from TS/JSX/TSRX) that rewrites valid unshadowed
 * `new Worker(new URL('./foo.worker.ts', import.meta.url), ...)` and
 * `new globalThis.Worker(new URL(...))` calls into placeholder tokens.
 *
 * Invalid/dynamic `new Worker(...)` expressions are intentionally NOT rejected here so dead
 * `import.meta.env.BAKE_TARGET === 'web'` branches are tree-shaken away first; call
 * `validateNativeWorkerCalls` on the final post-treeshake chunks to enforce fail-closed rules.
 */
export function rewriteWorkerConstructors(
  code: string,
  filePath: string,
  root: string,
  parseAst: (code: string) => any,
  registry: Map<string, DiscoveredWorker>,
): { code: string; changed: boolean; errors: BuildFinding[] } {
  const errors: BuildFinding[] = [];
  if (!code.includes('import.meta.url') || !/\bnew\s+(?:[A-Za-z_$][\w$]*\s*\.\s*)*Worker\b/.test(code)) {
    return { code, changed: false, errors };
  }

  let ast: any;
  try {
    ast = parseAst(code);
  } catch {
    return { code, changed: false, errors };
  }

  const unshadowed = unshadowedWorkerCalleeNodes(ast);
  if (unshadowed.size === 0) {
    return { code, changed: false, errors };
  }

  const relFile = relative(realpathOr(root), realpathOr(filePath)).replaceAll('\\', '/');
  const edits: { start: number; end: number; replacement: string }[] = [];

  walkAst(ast, (node) => {
    if (node.type !== 'NewExpression') return;
    if (!isUnshadowedWorkerCallee(node.callee, unshadowed)) return;

    const arg0 = node.arguments?.[0];
    const lit0 = stringLiteral(arg0);
    if (lit0 && (lit0.startsWith('__BAKE_WORKER_') || lit0.startsWith('chunks/worker-'))) {
      return;
    }

    if (
      !arg0 ||
      arg0.type !== 'NewExpression' ||
      arg0.callee?.type !== 'Identifier' ||
      arg0.callee.name !== 'URL' ||
      arg0.arguments?.length !== 2 ||
      !isImportMetaUrl(arg0.arguments[1])
    ) {
      // Leave untouched; if this call survives tree-shaking, validateNativeWorkerCalls fails closed.
      return;
    }

    const spec = stringLiteral(arg0.arguments[0]);
    if (!spec || (!spec.startsWith('./') && !spec.startsWith('../'))) {
      return;
    }

    const pos = lineColAt(code, node.start ?? 0);
    const resolved = resolveWorkerEntry(filePath, spec);
    if (!resolved) {
      errors.push({
        file: relFile,
        line: pos.line,
        column: pos.column,
        id: 'worker-missing',
        message: `Worker entry '${spec}' could not be resolved from ${relFile} (worker-missing).`,
      });
      return;
    }

    let entry = registry.get(resolved);
    if (!entry) {
      const idx = registry.size;
      entry = {
        placeholder: `__BAKE_WORKER_${idx}__`,
        entryPath: resolved,
        stem: sanitizeWorkerStem(resolved),
        refFile: relFile,
        refLine: pos.line,
        refColumn: pos.column,
      };
      registry.set(resolved, entry);
    }

    if (typeof arg0.start === 'number' && typeof arg0.end === 'number') {
      edits.push({
        start: arg0.start,
        end: arg0.end,
        replacement: JSON.stringify(entry.placeholder),
      });
    }
  });

  if (edits.length === 0) {
    return { code, changed: false, errors };
  }

  edits.sort((a, b) => b.start - a.start);
  let out = code;
  for (const edit of edits) {
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end);
  }
  return { code: out, changed: true, errors };
}

/**
 * Post-tree-shaking fail-closed validation on final native bundle chunks:
 * every surviving unshadowed `new Worker(...)` / `new globalThis.Worker(...)` MUST reference
 * a bundled `chunks/worker-*.hbc` chunk (or placeholder). Dead `BAKE_TARGET === 'web'` branches
 * have already been eliminated, so web-only `new Worker(URL.createObjectURL(...))` never false-fails.
 */
/**
 * Validates surviving unshadowed `new Worker(...)` calls in an already-parsed chunk AST,
 * reusing `freeRefs` when available so zero extra `parseAst` or `freeReferences` pass is needed.
 */
export function validateWorkerProgram(
  program: any,
  code: string,
  fileName: string,
  locate?: (offset: number) => { file: string; line: number; column: number } | null,
  freeRefs?: { name: string; node: any }[],
): BuildFinding[] {
  if (!/\bnew\s+(?:[A-Za-z_$][\w$]*\s*\.\s*)*Worker\b/.test(code)) return [];
  const unshadowed = freeRefs
    ? new Set(freeRefs.filter((r) => r.name === 'Worker').map((r) => r.node))
    : unshadowedWorkerCalleeNodes(program);
  if (unshadowed.size === 0) return [];
  const errors: BuildFinding[] = [];
  walkAst(program, (node) => {
    if (node.type !== 'NewExpression') return;
    if (!isUnshadowedWorkerCallee(node.callee, unshadowed)) return;

    const arg0 = node.arguments?.[0];
    const lit0 = stringLiteral(arg0);
    if (lit0 && (lit0.startsWith('chunks/worker-') || lit0.startsWith('__BAKE_WORKER_'))) {
      return;
    }

    const mapped = typeof node.start === 'number' ? locate?.(node.start) : null;
    const fallback = lineColAt(code, node.start ?? 0);
    errors.push({
      file: mapped?.file ?? fileName,
      line: mapped?.line ?? fallback.line,
      column: mapped?.column ?? fallback.column,
      id: 'worker-specifier',
      message:
        "Native targets bundle Dedicated Workers ahead of time: pass `new Worker(new URL('./my.worker.ts', import.meta.url), { type: 'module' })` with a static relative path (worker-specifier).",
    });
  });
  return errors;
}

export function validateNativeWorkerCalls(
  chunks: { code: string; fileName: string }[],
  parseAst: (code: string) => any,
  locate?: (chunkIndex: number, offset: number) => { file: string; line: number; column: number } | null,
  preparsed?: ReadonlyMap<string, any>,
): BuildFinding[] {
  const errors: BuildFinding[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    if (!/\bnew\s+(?:[A-Za-z_$][\w$]*\s*\.\s*)*Worker\b/.test(chunk.code)) continue;
    let ast: any = preparsed?.get(chunk.fileName);
    if (!ast) {
      try {
        ast = parseAst(chunk.code);
      } catch {
        continue;
      }
    }
    errors.push(...validateWorkerProgram(ast, chunk.code, chunk.fileName, (off) => locate?.(i, off) ?? null));
  }
  return errors;
}

/**
 * Fail-closed global check for compiled Dedicated Worker bundles: rejects DOM, UI, Node.js,
 * and unimplemented globals (e.g. `window`, `document`, `fetch`, `WebSocket`, `native`, nested `Worker`)
 * so worker scripts fail at build time rather than throwing ReferenceError on device.
 */
export function checkWorkerChunkGlobals(
  worker: CompiledWorkerChunk,
  parseAst: (code: string) => any,
  root: string,
  target = 'native',
): BuildFinding[] {
  const errors: BuildFinding[] = [];
  let ast: any;
  try {
    ast = parseAst(worker.code);
  } catch {
    return errors;
  }
  const relFile = relative(realpathOr(root), realpathOr(worker.entryPath)).replaceAll('\\', '/');
  const dead = deadBranches(ast);
  const deadRanges: [number, number][] = [...dead].map((d) => [d.start, d.end]);
  const isDead = (pos: number): boolean => deadRanges.some(([a, b]) => pos >= a && pos < b);
  const scopes = new WeakMap<any, Set<string> | undefined>();
  const guardedPaths = new WeakMap<any, Set<string>>();
  const refs = freeReferences(ast, undefined, scopes, guardedPaths, undefined, true);
  const seen = new Set<string>();
  for (const ref of refs) {
    if (ref.guarded || isDead(ref.node?.start ?? 0)) continue;
    const name = ref.name;
    if (WORKER_RUNTIME_GLOBALS.has(name)) continue;
    if (WORKER_PREFIXES.some((p) => name.startsWith(p))) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    const pos = lineColAt(worker.code, ref.node?.start ?? 0);
    if (name === 'importScripts') {
      errors.push({
        file: relFile,
        line: pos.line,
        column: pos.column,
        id: 'worker-import-scripts',
        subject: 'importScripts',
        message:
          '`importScripts` is not supported inside a BakeNative Dedicated Worker: worker scripts are bundled ahead of time into Hermes bytecode. Instead: use static ES `import` statements (worker-import-scripts).',
      });
      continue;
    }
    if (name === 'Worker') {
      errors.push({
        file: relFile,
        line: pos.line,
        column: pos.column,
        id: 'worker-global',
        subject: 'Worker',
        message:
          'Nested `Worker` creation is not supported inside a BakeNative Dedicated Worker (worker-global). Spawn workers from the main thread and coordinate via postMessage.',
      });
      continue;
    }
    errors.push({
      file: relFile,
      line: pos.line,
      column: pos.column,
      id: 'worker-global',
      subject: name,
      message: `\`${name}\` is not available inside a BakeNative Dedicated Worker (worker-global). Move UI/network/native-module calls to the main thread and communicate via postMessage.`,
    });
  }
  const workerMemberGlobals = new Set(['console', 'performance', 'crypto', 'URL', 'DOMException']);
  for (const finding of [
    ...(worker.code.includes('import') ? unresolvedImportIssues(ast) : []),
    ...globalMemberIssues(ast, dead, refs, scopes, guardedPaths, workerMemberGlobals),
    ...timerStringIssues(ast, dead, refs),
    ...regexpFlagIssues(ast, dead, refs, guardedPaths),
  ]) {
    const pos = lineColAt(worker.code, finding.start ?? 0);
    errors.push({ file: relFile, line: pos.line, column: pos.column, ...finding });
  }
  for (const u of intlUses(ast)) {
    const pos = lineColAt(worker.code, u.start ?? 0);
    errors.push({
      file: relFile,
      line: pos.line,
      column: pos.column,
      id: 'intl-unsupported',
      subject: `Intl.${u.name}`,
      message: intlMessage(u.name, target, { entry: [] }),
    });
  }
  return errors;
}

/**
 * Vite/Rolldown plugin for native builds (normal phase, AFTER TS/JSX/TSRX compilation and
 * BEFORE Vite's built-in `vite:worker-import-meta-url` plugin) that discovers and rewrites
 * standard `new Worker(new URL('./...', import.meta.url))` calls into worker placeholders.
 */
export function nativeWorkersPlugin(root: string, parseAst: (code: string) => any) {
  const registry = new Map<string, DiscoveredWorker>();
  const errors: BuildFinding[] = [];
  const seenErrorKeys = new Set<string>();

  const plugin = {
    name: 'bake-native-workers',
    transform: {
      filter: {
        id: { include: /\.(?:[jt]sx?|mjs|mts|tsrx)(?:\?|$)/, exclude: /[\\/]node_modules[\\/]/ },
        code: 'Worker',
      },
      handler(code: string, id: string) {
        const file = id.split('?')[0];
        if (
          id.startsWith('\0') ||
          file.includes('/node_modules/') ||
          file.includes('\\node_modules\\') ||
          !/\.(?:[jt]sx?|mjs|mts|tsrx)$/.test(file) ||
          !code.includes('Worker')
        ) {
          return null;
        }
        const res = rewriteWorkerConstructors(code, file, root, parseAst, registry);
        for (const err of res.errors) {
          const key = `${err.file}:${err.line}:${err.column}:${err.id}`;
          if (!seenErrorKeys.has(key)) {
            seenErrorKeys.add(key);
            errors.push(err);
          }
        }
        return res.changed ? { code: res.code, map: null } : null;
      },
    },
  };

  return { plugin, registry, errors };
}

/**
 * Bundles each discovered worker entry whose placeholder survived tree-shaking as an independent
 * IIFE script ready for `hermesc -emit-async-break-check` (`chunks/worker-<stem>-<hash8>.hbc`).
 */
export async function bundleNativeWorkers(
  workers: DiscoveredWorker[],
  opts: {
    root: string;
    target?: string;
    build: (config: Record<string, any>) => Promise<any>;
    define: Record<string, string>;
    plugins?: any[];
  },
): Promise<CompiledWorkerChunk[]> {
  const compiled: CompiledWorkerChunk[] = [];
  for (const w of workers) {
    const outputs = await buildWorkerBundle(opts.build, {
      root: opts.root,
      entryPath: w.entryPath,
      stem: w.stem,
      target: opts.target,
      define: opts.define,
      plugins: opts.plugins ?? [],
    });
    const chunk = outputs.find((o) => o.type === 'chunk' && typeof o.code === 'string');
    if (!chunk || typeof chunk.code !== 'string') {
      throw new Error(`Worker bundle produced no JS output for ${w.entryPath}`);
    }
    const contentHash = sha256(chunk.code).slice(0, 8);
    const base = `chunks/worker-${w.stem}-${contentHash}`;
    const code = `${chunk.code}\n//# sourceURL=${base}.js\n`;
    compiled.push({
      placeholder: w.placeholder,
      code,
      jsRel: `${base}.js`,
      hbcRel: `${base}.hbc`,
      sourceUrl: `${base}.js`,
      sourceMap: chunk.map ?? null,
      chunkFileName: chunk.fileName,
      entryPath: w.entryPath,
      isWorker: true,
    });
  }
  return compiled;
}

/** Replaces worker placeholder tokens with their final content-hashed `.hbc` chunk paths. */
export function applyWorkerPlaceholders(source: string, compiled: CompiledWorkerChunk[]): string {
  let out = source;
  for (const w of compiled) {
    if (out.includes(w.placeholder)) {
      out = out.replaceAll(w.placeholder, w.hbcRel);
    }
  }
  return out;
}
