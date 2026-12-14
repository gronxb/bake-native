import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, relative, resolve } from 'node:path';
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
}

export interface CompiledWorkerChunk {
  placeholder: string;
  code: string;
  jsRel: string;
  hbcRel: string;
}

const WORKER_EXTS = ['', '.ts', '.mts', '.js', '.mjs', '.tsx', '.jsx'];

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
  return (
    obj?.type === 'MetaProperty' &&
    obj.meta?.name === 'import' &&
    obj.property?.name === 'meta'
  );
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

function walkAst(node: any, visit: (n: any) => void): void {
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const val of Object.values(node)) {
    if (Array.isArray(val)) {
      for (const item of val) {
        if (item && typeof item === 'object' && typeof item.type === 'string') {
          walkAst(item, visit);
        }
      }
    } else if (val && typeof val === 'object' && typeof (val as any).type === 'string') {
      walkAst(val, visit);
    }
  }
}

/**
 * Pure AST pass that finds every `new Worker(...)` expression in `code`:
 * - Valid `new Worker(new URL('./foo.worker.ts', import.meta.url), ...)` calls have their
 *   first argument rewritten to a unique placeholder token and their resolved entry recorded.
 * - Unsupported dynamic or non-relative worker specifiers are reported as fail-closed findings.
 */
export function rewriteWorkerConstructors(
  code: string,
  filePath: string,
  root: string,
  parseAst: (code: string) => any,
  registry: Map<string, DiscoveredWorker>,
): { code: string; changed: boolean; errors: BuildFinding[] } {
  const errors: BuildFinding[] = [];
  if (!code.includes('Worker')) {
    return { code, changed: false, errors };
  }

  let ast: any;
  try {
    ast = parseAst(code);
  } catch {
    return { code, changed: false, errors };
  }

  const relFile = relative(realpathOr(root), realpathOr(filePath)).replaceAll('\\', '/');
  const edits: { start: number; end: number; replacement: string }[] = [];

  walkAst(ast, (node) => {
    if (node.type !== 'NewExpression') return;
    if (node.callee?.type !== 'Identifier' || node.callee.name !== 'Worker') return;

    const arg0 = node.arguments?.[0];
    const pos = lineColAt(code, node.start ?? 0);

    // Already lowered (e.g. second pass or placeholder)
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
      errors.push({
        file: relFile,
        line: pos.line,
        column: pos.column,
        id: 'worker-specifier',
        message:
          "Native targets bundle Dedicated Workers ahead of time: pass `new Worker(new URL('./my.worker.ts', import.meta.url), { type: 'module' })` with a static relative path (worker-specifier).",
      });
      return;
    }

    const spec = stringLiteral(arg0.arguments[0]);
    if (!spec || (!spec.startsWith('./') && !spec.startsWith('../'))) {
      errors.push({
        file: relFile,
        line: pos.line,
        column: pos.column,
        id: 'worker-specifier',
        message:
          `Worker script specifier must be a static relative path ('./...' or '../...'), got ${spec ? JSON.stringify(spec) : 'a dynamic expression'} (worker-specifier).`,
      });
      return;
    }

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
 * Vite/Rolldown plugin for native builds that discovers and rewrites standard
 * `new Worker(new URL('./...', import.meta.url))` calls into bundled worker chunk placeholders.
 */
export function nativeWorkersPlugin(root: string, parseAst: (code: string) => any) {
  const registry = new Map<string, DiscoveredWorker>();
  const errors: BuildFinding[] = [];
  const seenErrorKeys = new Set<string>();

  const plugin = {
    name: 'bake-native-workers',
    enforce: 'pre',
    transform(code: string, id: string) {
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
  };

  return { plugin, registry, errors };
}

/**
 * Bundles each discovered worker entry independently as a clean IIFE script ready for `hermesc`
 * compilation (`chunks/worker-<stem>-<hash8>.hbc`) and returns the placeholder replacements.
 */
export async function bundleNativeWorkers(
  workers: DiscoveredWorker[],
  opts: { root: string; build: (config: Record<string, any>) => Promise<any>; define: Record<string, string>; plugins?: any[] },
): Promise<CompiledWorkerChunk[]> {
  const compiled: CompiledWorkerChunk[] = [];
  for (const w of workers) {
    const result = await opts.build({
      root: opts.root,
      configFile: false,
      logLevel: 'silent',
      define: opts.define,
      plugins: opts.plugins ?? [],
      build: {
        write: false,
        minify: false,
        target: 'es2020',
        cssCodeSplit: false,
        reportCompressedSize: false,
        lib: {
          entry: w.entryPath,
          name: '__bakeWorker',
          formats: ['iife'],
          fileName: () => `${w.stem}.js`,
        },
        rolldownOptions: {
          output: {
            inlineDynamicImports: true,
          },
        },
      },
    });
    const outputs: any[] = (Array.isArray(result) ? result : [result]).flatMap((r: any) => r.output);
    const chunk = outputs.find((o: any) => o.type === 'chunk');
    if (!chunk) {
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
