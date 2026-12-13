#!/usr/bin/env node
// No tracked source imports a file git ignores: such a file exists in the worktree that ran the
// check but not in a clone (a vendored copy under a `vendor/` directory, which .gitignore
// ignores, once passed every check and then broke the example on main).
//   node tools/check-ignored-imports.ts [--root <dir>]   (part of pnpm check, --quick too)
// Scans the tracked adapter sources, examples/*/src and packages/*/src (any depth), resolves every
// relative import (import / export from, import(), require(), new URL(…, import.meta.url), CSS
// @import / url()) and fails when the file it resolves to is ignored by git (`git check-ignore`).
// Exit 1 with file:line: specifier -> target and the fix.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const SCOPES = ['examples/*/src/*', 'packages/*/src/*', 'packages/react/*', 'packages/octane/*'];
const SOURCE = /\.(m?[jt]sx?|cjs|cts|mts|tsrx|css)$/;
const EXTS = ['.ts', '.tsx', '.tsrx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.json', '.css'];

export const HOW_TO_FIX =
  'The imported file is ignored by git, so it is missing from every clone. Commit it (add a `!` exception to .gitignore, ' +
  'e.g. `!/examples/<app>/src/vendor/`, or move it out of the ignored directory), or stop importing it.';

const PATTERNS = [
  /\b(?:import|export)\s[^'"`;]*?\bfrom\s*(['"])([^'"]+)\1/g, // import x from '…', export { y } from '…'
  /\bimport\s*(['"])([^'"]+)\1/g, // import '…'
  /\bimport\s*\(\s*(['"])([^'"]+)\1\s*\)/g, // import('…')
  /\brequire\s*\(\s*(['"])([^'"]+)\1\s*\)/g, // require('…')
  /\bnew\s+URL\s*\(\s*(['"])([^'"]+)\1\s*,\s*import\.meta\.url/g, // new URL('…', import.meta.url)
  /@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1/g, // CSS @import '…' / url(…)
  /\burl\(\s*(['"]?)([^'")\s]+)\1\s*\)/g, // CSS url(…)
];

/** Relative specifiers in `text`: [{ line, spec }] (1-based lines). */
export function relativeImports(text) {
  const out = [];
  const seen = new Set();
  for (const re of PATTERNS) {
    for (const m of text.matchAll(re)) {
      const spec = m[2].replace(/[?#].*$/, '');
      if (!spec.startsWith('./') && !spec.startsWith('../')) continue;
      const line = text.slice(0, m.index + m[0].indexOf(m[2])).split('\n').length;
      const key = `${line}:${spec}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ line, spec });
      }
    }
  }
  return out.sort((a, b) => a.line - b.line);
}

/** The file (or directory) a relative specifier from `file` resolves to (repository-relative), or null. */
export function resolveImport(root, file, spec) {
  const base = posix.normalize(posix.join(posix.dirname(file), spec));
  const isFile = (rel) => {
    try {
      return statSync(join(root, rel)).isFile();
    } catch {
      return false;
    }
  };
  const candidates = [base, ...EXTS.map((e) => base + e), ...EXTS.map((e) => posix.join(base, 'index' + e))];
  // TypeScript's `./x.js` that names `./x.ts`.
  const js = base.match(/^(.*)\.(m?)js$/);
  if (js) candidates.push(`${js[1]}.${js[2]}ts`, `${js[1]}.tsx`, `${js[1]}.tsrx`);
  // A directory with no index file (a package entered through package.json): the directory itself.
  const isDir = (rel) => {
    try {
      return statSync(join(root, rel)).isDirectory();
    } catch {
      return false;
    }
  };
  return candidates.find(isFile) ?? (isDir(base) ? base : null);
}

const git = (root, args, input?: any) =>
  spawnSync('git', args, { cwd: root, encoding: 'utf8', input, maxBuffer: 256 << 20 });

/** Violations under `root`: [{ file, line, spec, target }]. */
export function check(root = repo) {
  const tracked = execFileSync('git', ['ls-files', '-z', '--', ...SCOPES], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 << 20,
  })
    .split('\0')
    .filter((f) => f && SOURCE.test(f) && !f.includes('/node_modules/'));
  const found = [];
  for (const file of tracked) {
    if (!existsSync(join(root, file))) continue; // deleted in the working tree
    for (const { line, spec } of relativeImports(readFileSync(join(root, file), 'utf8'))) {
      const target = resolveImport(root, file, spec);
      if (target) found.push({ file, line, spec, target });
    }
  }
  if (!found.length) return [];
  // check-ignore consults the index by default, so force-added files are safe.
  // Keep the target list on stdin even when it exceeds the Windows command line limit.
  const targets = [...new Set(found.map((f) => f.target))];
  const r = git(root, ['check-ignore', '--stdin', '-z'], targets.join('\0') + '\0');
  if (r.error) throw r.error;
  if (r.status !== 0 && r.status !== 1) throw new Error(`git check-ignore failed: ${r.stderr}`);
  const ignored = new Set(r.stdout.split('\0').filter(Boolean));
  return found.filter((f) => ignored.has(f.target));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--root');
  const root = i >= 0 ? resolve(process.argv[i + 1]) : repo;
  const violations = check(root);
  if (violations.length === 0) {
    console.log('check-ignored-imports: no tracked source imports an ignored file');
  } else {
    for (const v of violations) console.error(`${v.file}:${v.line}: ${v.spec} -> ${v.target} (ignored by git)`);
    console.error(
      `\ncheck-ignored-imports: ${violations.length} import${violations.length === 1 ? '' : 's'} of ignored files.`,
    );
    console.error(HOW_TO_FIX);
    process.exit(1);
  }
}
