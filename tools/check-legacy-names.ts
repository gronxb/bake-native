#!/usr/bin/env node
// No names from before the rename. BakeNative was Octapus: its packages were @octapus-js/*, its CLI
// `oct` (with the tools oct-css-lint, oct-bake, oct-snap), its first-screen file `.octframe`, its
// variables OCTAPUS_* / OCT_* and its Swift and Kotlin symbols Oct*. Someone who installs BakeNative
// meets none of them: not in the packages, the CLI's help and errors, the templates and the code
// `bake` generates, the docs and /llms.txt, the registry or the tools' --version lines.
// Retired internal terms are held to the same rule: the first-screen snapshot is a binary `.baked`
// file and its magic number is `BAKED_MAGIC`; the four ASCII letters of that magic are never a name.
//   node tools/check-legacy-names.ts            every tracked file but ALLOWED (part of pnpm check)
//   node tools/check-legacy-names.ts <path...>  files or directories as they are, binaries too: an
//                                                unpacked tarball, an app from `bake create`, the
//                                                docs build output
// A line that keeps an old name on purpose (reading a legacy config or lock file, accepting a legacy
// registry) carries the comment `bake-legacy-name`. Exit 1 on any other match, with the place, the
// name and what replaced it.
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The old names and what replaced each. `textOnly`: not looked for inside binary files. */
export const NAMES: { id: string; re: RegExp; now: string; textOnly?: boolean }[] = [
  { id: 'octapus', re: /octapus/gi, now: 'BakeNative: @bake-native/*, bake-native.com, BakeNative* symbols' },
  { id: 'octframe', re: /octframe/gi, now: '.baked' },
  { id: 'oct', re: /(?<![\w./-])oct(?![\w-])/g, now: 'the bake CLI' },
  { id: 'oct-', re: /(?<![A-Za-z])oct-(?=[a-z])/g, now: 'bake-*' },
  // Not Octane's own `__oct_*` properties.
  { id: 'oct_', re: /(?<![A-Za-z_])oct_(?=[a-z])/g, now: 'bake_*' },
  // Not the month in a date table ("…SepOctNov…").
  { id: 'Oct', re: /Oct(?=[A-Z])(?!Nov)/g, now: 'BakeNative*' },
  { id: 'OCT_', re: /(?<![A-Za-z])OCT_(?=[A-Z0-9])/g, now: 'BAKE_*' },
  {
    id: 'v2',
    re: /bake-native-v2|\bbakenative\s+v2\b|\bv2\s+(?:direct|native|signal)\b/gi,
    now: 'BakeNative (Signal Engine architecture; no v2 suffix)',
  },
  // The snapshot format's internal magic, retired as a name. Every real `.baked` file starts with
  // those bytes, so binaries are not searched.
  {
    id: 'BN2B',
    re: /bn2b/gi,
    now: 'binary `.baked` (the format) or BAKED_MAGIC (the magic number)',
    textOnly: true,
  },
];

export const MARKER = 'bake-legacy-name';

/**
 * Tracked files that keep old names, by path (and, with `match`, only on lines that match it).
 * Nothing here ships or is read as current documentation.
 */
export const ALLOWED = [
  { path: /^tools\/check-legacy-names(\.test)?\.ts$/, why: 'this check and its cases' },
  {
    path: /\/tests\/golden\/|^native\/rust\/crates\/bake-text\/corpus\/|^native\/rust\/apple\/Tests\/BakeTextAppleTests\/TextCases\.swift$|^tests\/e2e\/parity5\/screens\/CssC1\.tsrx$/,
    why: 'text and layout cases checked against recorded Chromium output: other text is another case',
  },
  {
    path: /^native\/uikit-tests\/|^native\/android\/[^/]+\/src\/test\//,
    match: /octapusjs\.dev/,
    why: 'example URLs in unit tests (never opened)',
  },
  { path: /^native\/rust\/vendor\//, why: 'vendored taffy and its patch notes' },
  { path: /^patches\//, why: 'patches of third-party packages for the examples (hashed in the lockfile)' },
  { path: /^registry\/legacy-index\.json$/, why: 'the format 1 index legacy clients read at octapusjs.dev/r' },
  {
    path: /^(CONTRIBUTING\.md|docs\/design\/bake-add\.md)$/,
    match: /octapus|\boct\b|oct-modules/,
    why: 'the legacy registry host and lock format, for maintainers',
  },
  {
    path: /^docs\/content\/docs\/(guides\/bake-add|reference\/config)\.mdx$/,
    match: /oct-modules\.json|oct\.config\.\*/,
    why: 'how the CLI migrates a legacy lock or config file',
  },
  {
    path: /^examples\/codex-relay\/src\/components\/chat\/workspace-preview\/workspace-code-editor-html\.ts$/,
    why: 'upstream vendored code editor HTML bundle (contains unrelated octal/October identifiers)',
  },
];

export const HOW_TO_FIX =
  'BakeNative was renamed from Octapus, and some internal terms are retired. Use the current name (shown after each match). A line that must keep an old name ' +
  `(reading a legacy file, accepting a legacy registry) carries the comment ${MARKER}; data recorded before the rename goes in ALLOWED ` +
  'in tools/check-legacy-names.ts with the reason.';

/** A binary file: a NUL byte in its first 8 KB (as git decides). */
export const isBinary = (bytes) => bytes.subarray(0, 8192).includes(0);

/** Every old name in `text`: [{ line, column, id, match }] (1-based); lines with the marker are skipped. */
export function findLegacyNames(text, { lineAllowed = (() => false) as (line: string) => boolean } = {}) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes(MARKER) || lineAllowed(line)) continue;
    for (const { id, re } of NAMES) {
      for (const m of line.matchAll(re)) out.push({ line: i + 1, column: m.index + 1, id, match: m[0], text: line });
    }
  }
  return out;
}

/** The registry/r version files that are not their module's latest: published, never changed. */
function supersededRegistryFiles(root) {
  try {
    const index = JSON.parse(readFileSync(join(root, 'registry/r/index.json'), 'utf8'));
    return new Set(
      Object.entries<any>(index.modules).flatMap(([name, m]) =>
        Object.keys(m.versions)
          .filter((v) => v !== m.latest)
          .map((v) => `registry/r/${name}/${v}.json`),
      ),
    );
  } catch {
    return new Set();
  }
}

/** Matches in tracked `files` (relative to `root`), but ALLOWED. */
export function checkTracked(files, root = repo) {
  const superseded = supersededRegistryFiles(root);
  const out = [];
  for (const file of files) {
    const path = file.replaceAll('\\', '/');
    if (superseded.has(path)) continue;
    const rules = ALLOWED.filter((a) => a.path.test(path));
    if (rules.some((a) => !a.match)) continue;
    let bytes;
    try {
      if (!lstatSync(join(root, file)).isFile()) continue;
      bytes = readFileSync(join(root, file));
    } catch {
      continue; // deleted in the working tree
    }
    if (isBinary(bytes)) continue;
    const lineAllowed = (line) => rules.some((a) => a.match.test(line));
    for (const v of findLegacyNames(bytes.toString('utf8'), { lineAllowed })) out.push({ file, ...v });
  }
  return out;
}

/** Matches in files and directories as they are (binaries read byte for byte): [{ file, line | offset, id, match, text }]. */
export function checkPaths(paths) {
  const out = [];
  const visit = (path) => {
    const st = lstatSync(path);
    if (st.isDirectory()) {
      for (const name of readdirSync(path).sort()) if (name !== '.git') visit(join(path, name));
      return;
    }
    if (!st.isFile()) return;
    const bytes = readFileSync(path);
    if (!isBinary(bytes)) {
      for (const v of findLegacyNames(bytes.toString('utf8'))) out.push({ file: path, ...v });
      return;
    }
    const text = bytes.toString('latin1');
    for (const { id, re, textOnly } of NAMES) {
      if (textOnly) continue;
      for (const m of text.matchAll(re)) {
        const around = text.slice(Math.max(0, m.index - 40), m.index + 40).replace(/[^\x20-\x7e]/g, '.');
        out.push({ file: path, offset: m.index, id, match: m[0], text: around });
      }
    }
  };
  for (const p of paths) visit(p);
  return out;
}

const trackedFiles = () =>
  execFileSync('git', ['ls-files', '-z'], { cwd: repo, encoding: 'utf8', maxBuffer: 256 << 20 })
    .split('\0')
    .filter(Boolean);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const found = args.length ? checkPaths(args) : checkTracked(trackedFiles());
  const now = Object.fromEntries(NAMES.map((n) => [n.id, n.now]));
  if (found.length === 0) {
    console.log(
      `check-legacy-names: ${args.length ? args.join(', ') : 'tracked files'}: no names from before the rename`,
    );
  } else {
    for (const v of found) {
      const where = v.offset != null ? `${v.file}@0x${v.offset.toString(16)}` : `${v.file}:${v.line}:${v.column}`;
      const context = v.offset != null ? v.text : v.text.trim().slice(0, 160);
      console.error(`${where}: ${v.match} (now ${now[v.id]})  ${context}`);
    }
    console.error(
      `\ncheck-legacy-names: ${found.length} old name${found.length === 1 ? '' : 's'} in ${new Set(found.map((v) => v.file)).size} file(s).`,
    );
    console.error(HOW_TO_FIX);
    process.exit(1);
  }
}
