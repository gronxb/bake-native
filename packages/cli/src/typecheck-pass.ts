import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { isVendorPath } from '@bake-native/compiler';

export interface TypecheckDiagnostic {
  file: string;
  line: number;
  column: number;
  code: string;
  id: string;
  message: string;
}

export interface TypecheckResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  tool?: string;
  ms: number;
  errors: TypecheckDiagnostic[];
  diagnostics: string[];
  /** The app's source files the type checker cannot read. */
  unchecked?: string[];
}

export interface TypecheckExecResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export type TypecheckExec = (bin: string, args: string[], cwd: string) => TypecheckExecResult;

const LINE_PAREN = /^(.+?)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.+)$/;
const LINE_COLON = /^(.+?):(\d+):(\d+)\s*-\s*error\s+(TS\d+):\s*(.+)$/;
const MISSING_TSRX = /^Cannot find module '(\.{1,2}\/[^']+\.tsrx)'/;
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist']);
const LINE_GLOBAL = /^error\s+(TS\d+):\s*(.+)$/;

function normalizeDiagFile(rawFile: string, root: string): string {
  const trimmed = rawFile.trim();
  const abs = isAbsolute(trimmed) ? trimmed : resolve(root, trimmed);
  return relative(resolve(root), abs).replaceAll('\\', '/');
}

/**
 * Parses `tsrs` / `tsc --noEmit --pretty false` output into structured app-only diagnostics.
 * Errors originating inside `node_modules/` or outside the app root are excluded so third-party
 * declaration noise does not block app checks.
 */
export function parseTypecheckDiagnostics(
  output: string,
  root: string,
): { appErrors: TypecheckDiagnostic[]; ignoredVendorCount: number } {
  const appErrors: TypecheckDiagnostic[] = [];
  let ignoredVendorCount = 0;

  for (const rawLine of output.split(/\r?\n/)) {
    const lineText = rawLine.trimEnd();
    if (!lineText) continue;

    const match = LINE_PAREN.exec(lineText) ?? LINE_COLON.exec(lineText);
    if (match) {
      const [, rawFile, lineStr, colStr, code, message] = match;
      const file = normalizeDiagFile(rawFile, root);
      if (isVendorPath(file) || file.startsWith('../')) {
        ignoredVendorCount++;
        continue;
      }
      appErrors.push({
        file,
        line: Number(lineStr),
        column: Number(colStr),
        code,
        id: `typecheck-${code.toLowerCase()}`,
        message: message.trim(),
      });
      continue;
    }

    const globalMatch = LINE_GLOBAL.exec(lineText);
    if (globalMatch) {
      const [, code, message] = globalMatch;
      appErrors.push({
        file: 'tsconfig.json',
        line: 1,
        column: 1,
        code,
        id: `typecheck-${code.toLowerCase()}`,
        message: message.trim(),
      });
    }
  }

  return { appErrors, ignoredVendorCount };
}

/** The app's `.tsrx` files, relative to `root`: neither `tsc` nor `tsrs` reads them (#621). */
export function uncheckedSources(root: string, dir = ''): string[] {
  const at = join(root, dir);
  if (!existsSync(at)) return [];
  return readdirSync(at, { withFileTypes: true })
    .flatMap((entry) => {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory())
        return entry.name.startsWith('.') || SKIPPED_FOLDERS.has(entry.name) ? [] : uncheckedSources(root, path);
      return entry.name.endsWith('.tsrx') ? [path] : [];
    })
    .sort();
}

/** Walks up from `root` to locate `tsrs` (preferred) or `tsc` in `node_modules/.bin`. */
export function resolveTypecheckerBin(
  root: string,
  opts: { platform?: NodeJS.Platform; exists?: (p: string) => boolean } = {},
): { bin: string; tool: 'tsrs' | 'tsc' } | null {
  const platform = opts.platform ?? process.platform;
  const exists = opts.exists ?? existsSync;
  const ext = platform === 'win32' ? '.cmd' : '';
  let dir = resolve(root);
  while (true) {
    for (const tool of ['tsrs', 'tsc'] as const) {
      const candidate = join(dir, 'node_modules', '.bin', `${tool}${ext}`);
      if (exists(candidate)) return { bin: candidate, tool };
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function defaultExec(bin: string, args: string[], cwd: string): TypecheckExecResult {
  const res = spawnSync(bin, args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    status: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    error: res.error,
  };
}

/** Formats a single typecheck diagnostic to match BakeNative's `file:line:col  message (code)` style. */
export function formatTypecheckDiagnostic(d: TypecheckDiagnostic): string {
  return `${d.file}:${d.line}:${d.column}  ${d.message} (${d.code})`;
}

/**
 * Runs a `--noEmit` TypeScript check scoped to the app's own source files (`src/**`),
 * filtering out `node_modules/` declaration noise.
 */
export function runAppTypecheck(
  root: string,
  opts: {
    exec?: TypecheckExec;
    resolveBin?: (r: string) => { bin: string; tool: 'tsrs' | 'tsc' } | null;
    exists?: (p: string) => boolean;
  } = {},
): TypecheckResult {
  const exists = opts.exists ?? existsSync;
  const tsconfigPath = join(resolve(root), 'tsconfig.json');
  if (!exists(tsconfigPath)) {
    return {
      ok: true,
      skipped: true,
      reason: 'no tsconfig.json',
      ms: 0,
      errors: [],
      diagnostics: [],
    };
  }

  const found = (opts.resolveBin ?? resolveTypecheckerBin)(root);
  if (!found) {
    const msg =
      '--typecheck could not find `tsrs` or `tsc` in node_modules/.bin. Install `typescript` (or `@typescript/native-preview`) to enable typechecking.';
    return {
      ok: false,
      ms: 0,
      errors: [],
      diagnostics: [msg],
    };
  }

  const started = performance.now();
  const res = (opts.exec ?? defaultExec)(found.bin, ['--noEmit', '--pretty', 'false'], resolve(root));
  const ms = performance.now() - started;

  if (res.error) {
    return {
      ok: false,
      tool: found.tool,
      ms,
      errors: [],
      diagnostics: [`${found.tool} failed to start: ${res.error.message}`],
    };
  }

  const combined = [res.stdout, res.stderr].filter(Boolean).join('\n');
  const parsed = parseTypecheckDiagnostics(combined, root);
  // An import of a `.tsrx` file that exists is not an error of the app.
  const appErrors = parsed.appErrors.filter((e) => {
    const path = MISSING_TSRX.exec(e.message)?.[1];
    return !path || !exists(resolve(root, dirname(e.file), path));
  });
  const unchecked = uncheckedSources(resolve(root));

  if (parsed.appErrors.length === 0 && res.status !== 0 && parsed.ignoredVendorCount === 0) {
    const fallback = combined.trim() || `${found.tool} exited with status ${res.status}`;
    return {
      ok: false,
      tool: found.tool,
      ms,
      errors: [],
      diagnostics: [fallback],
      unchecked,
    };
  }

  return {
    ok: appErrors.length === 0,
    tool: found.tool,
    ms,
    errors: appErrors,
    diagnostics: appErrors.map(formatTypecheckDiagnostic),
    unchecked,
  };
}
