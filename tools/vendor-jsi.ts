#!/usr/bin/env node
// The JSI files `bake-native` carries (packages/cli/vendor/jsi): an app's own Intl library is compiled
// from them, so they must be exactly the ones the host's Hermes was built from.
//   node tools/vendor-jsi.ts [--from <Hermes checkout>]   copies them from the pinned commit
//                                                         (hermes.commit in packages/core/compat.json)
// `pnpm check` compares the copies with the pin and with that commit's file ids (tools/check-versions.ts).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const VENDORED_JSI = 'packages/cli/vendor/jsi';
export const JSI_VERSION_HEADER = 'packages/cli/native/intl/bake_jsi_version.h';
const SOURCES = [
  'LICENSE',
  ...['decorator.h', 'hermes-interfaces.h', 'instrumentation.h', 'jsi-inl.h', 'jsi.cpp', 'jsi.h'].map(
    (name) => `API/jsi/jsi/${name}`,
  ),
];
const localName = (path: string) => path.replace('API/jsi/', '');

export interface VendoredJsi {
  repository: string;
  commit: string;
  /** The path in the Hermes repository and its git object id there, by file name in the copy. */
  files: Record<string, { path: string; blob: string }>;
}

/** The object id git gives a file with this content. */
export const gitBlob = (bytes: Buffer): string =>
  createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** The version both sides of the library border compare (`BAKE_JSI_VERSION`). */
export const jsiVersion = (commit: string): string => commit.slice(0, 12);

export const jsiVersionHeader = (commit: string): string =>
  `// The JSI of the Hermes commit that both the host and the app's Intl library are compiled from.
// Written by tools/vendor-jsi.ts from hermes.commit in packages/core/compat.json.
#pragma once
#define BAKE_JSI_VERSION "${jsiVersion(commit)}"
`;

/** What differs between the copies and the pinned commit; [] when nothing does. `read` gives a copied file, or null. */
export function vendoredJsiIssues({
  commit,
  upstream,
  names,
  header,
  read,
}: {
  commit: string;
  upstream: VendoredJsi;
  names: readonly string[];
  header: string;
  read: (name: string) => Buffer | null;
}): string[] {
  const again = 'run `node tools/vendor-jsi.ts`';
  const issues: string[] = [];
  if (upstream.commit !== commit)
    issues.push(`${VENDORED_JSI} is the JSI of Hermes ${upstream.commit}; compat.json pins ${commit}: ${again}`);
  if (header.replaceAll('\r\n', '\n') !== jsiVersionHeader(commit))
    issues.push(`${JSI_VERSION_HEADER} does not name JSI ${jsiVersion(commit)}: ${again}`);
  for (const [name, { blob }] of Object.entries(upstream.files)) {
    const bytes = read(name);
    if (!bytes) issues.push(`${VENDORED_JSI}/${name} is missing: ${again}`);
    else if (gitBlob(bytes) !== blob)
      issues.push(`${VENDORED_JSI}/${name} differs from Hermes ${upstream.commit}: do not edit it, ${again}`);
  }
  for (const name of names)
    if (name !== 'upstream.json' && !upstream.files[name])
      issues.push(`${VENDORED_JSI}/${name} is not a file of the copy: remove it`);
  return issues;
}

/** The same for the files of the repository at `repo`. */
export function repositoryJsiIssues(repo: string): string[] {
  const dir = join(repo, VENDORED_JSI);
  return vendoredJsiIssues({
    commit: JSON.parse(readFileSync(join(repo, 'packages/core/compat.json'), 'utf8')).hermes.commit,
    upstream: JSON.parse(readFileSync(join(dir, 'upstream.json'), 'utf8')),
    names: readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        join(entry.parentPath, entry.name)
          .slice(dir.length + 1)
          .replaceAll('\\', '/'),
      ),
    header: readFileSync(join(repo, JSI_VERSION_HEADER), 'utf8'),
    read: (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name)) : null),
  });
}

function vendor(repo: string, checkout: string) {
  const { commit } = JSON.parse(readFileSync(join(repo, 'packages/core/compat.json'), 'utf8')).hermes;
  const git = (...args: string[]) => execFileSync('git', ['-C', checkout, ...args], { maxBuffer: 16 << 20 });
  const upstream: VendoredJsi & { $comment: string } = {
    $comment: 'JSI of the pinned Hermes commit, copied unchanged by tools/vendor-jsi.ts. "blob" is the git object id.',
    repository: 'https://github.com/facebook/hermes',
    commit,
    files: {},
  };
  const dir = join(repo, VENDORED_JSI);
  mkdirSync(join(dir, 'jsi'), { recursive: true });
  for (const path of SOURCES) {
    const blob = git('rev-parse', `${commit}:${path}`).toString().trim();
    writeFileSync(join(dir, localName(path)), git('cat-file', 'blob', blob));
    upstream.files[localName(path)] = { path, blob };
  }
  writeFileSync(join(dir, 'upstream.json'), JSON.stringify(upstream, null, 2) + '\n');
  writeFileSync(join(repo, JSI_VERSION_HEADER), jsiVersionHeader(commit));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const from = process.argv.indexOf('--from');
  const checkout = from > 0 ? resolve(process.argv[from + 1]!) : join(repo, 'vendor/hermes');
  if (!existsSync(checkout))
    throw new Error(`${checkout} is not a Hermes checkout: run \`pnpm hermes\`, or pass --from <checkout>`);
  vendor(repo, checkout);
  const issues = repositoryJsiIssues(repo);
  if (issues.length) throw new Error(issues.join('\n'));
  console.log(`JSI copied to ${VENDORED_JSI}`);
}
