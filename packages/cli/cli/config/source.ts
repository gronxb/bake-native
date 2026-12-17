import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { type ConfigFs, defaultConfigFs } from './fs.ts';
import type { FailFn } from './types.ts';

/** A config path for messages: relative to `cwd` when inside it, else absolute. */
export function displayPath(file: string, cwd = defaultConfigFs.cwd?.() ?? '.'): string {
  const rel = relative(cwd, file);
  return !rel ? basename(file) : rel.startsWith('..') ? file : rel;
}

/** `:line:column` (1-based) of offset `at` in `text`; '' for -1. */
export function position(text: string, at: number): string {
  if (at < 0) return '';
  const lines = text.slice(0, at).split('\n');
  return `:${lines.length}:${lines[lines.length - 1].length + 1}`;
}

/** `:line:column` of `needle` in the file (for `file:line:col` messages). */
export function locate(text: string, needle: string): string {
  return position(text, text.indexOf(needle));
}

/** Validate and resolve a relative path that must stay inside `rootDir` without symlinks. */
export function resolveContainedRelativePath(
  raw: unknown,
  field: string,
  rootDir: string,
  where: string,
  fail: FailFn,
  extRe?: RegExp,
  extDesc?: string,
  fs: ConfigFs = defaultConfigFs,
): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    fail(where, `${field} must be ${extDesc ?? 'a relative path'}`);
  }
  if (isAbsolute(raw) || /^[a-z]:[/\\]/i.test(raw) || raw.startsWith('\\\\')) {
    fail(where, `${field} must be relative to bake.config.ts`);
  }
  if (extRe && !extRe.test(raw)) {
    fail(where, `${field} must be ${extDesc}`);
  }
  const abs = resolve(rootDir, raw);
  const rel = relative(rootDir, abs);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    fail(where, `${field} must stay inside the app directory (got "${raw}")`);
  }
  if (!fs.existsSync(abs)) {
    fail(where, `${field}: cannot find "${raw}" relative to bake.config.ts`);
  }
  const lst = fs.lstatSync(abs);
  if (lst.isSymbolicLink()) {
    fail(where, `${field}: "${raw}" cannot be a symbolic link`);
  }
  const realRoot = fs.realpathSync(rootDir);
  const realTarget = fs.realpathSync(abs);
  const realRel = relative(realRoot, realTarget);
  if (realRel.startsWith('..') || isAbsolute(realRel)) {
    fail(where, `${field}: "${raw}" resolves outside the app directory`);
  }
  return realTarget;
}

/** Recursively ensure a resource directory is non-empty and contains only regular files and subdirectories. */
export function validateNoSymlinksAndNonEmpty(
  dir: string,
  field: string,
  where: string,
  fail: FailFn,
  fs: ConfigFs = defaultConfigFs,
): void {
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    fail(where, `${field}: cannot read directory ${dir}`);
  }
  if (!entries.length) {
    fail(where, `${field}: directory cannot be empty`);
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    const st = fs.lstatSync(full);
    if (st.isSymbolicLink()) {
      fail(where, `${field}: symbolic link "${entry}" is not allowed inside packaged resources`);
    }
    if (st.isDirectory()) {
      validateNoSymlinksAndNonEmpty(full, `${field}/${entry}`, where, fail, fs);
    } else if (!st.isFile()) {
      fail(where, `${field}: "${entry}" must be a regular file or directory`);
    }
  }
}
