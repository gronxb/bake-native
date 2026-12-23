// The license rules of the notices (third-party.ts): which licenses a shipped component may use, SPDX
// expressions, and the license texts kept in this repository.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalLicense, type NoticeComponent } from '../../packages/cli/src/notices.ts';

export const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const LICENSES = join(repo, 'tools/release/licenses');

/** SPDX licenses (and `<license> WITH <exception>` pairs) a shipped component may use. */
export const ALLOWED = new Set([
  '0BSD',
  'Apache-2.0',
  'Apache-2.0 WITH LLVM-exception',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BSL-1.0',
  'CC0-1.0',
  'dtoa',
  'ISC',
  'MIT',
  'MIT-0',
  'MPL-2.0',
  'NCSA',
  'OFL-1.1',
  'Unicode-3.0',
  'Unicode-DFS-2016',
  'Unlicense',
  'Zlib',
]);

/** Licenses outside ALLOWED, each allowed for one component only, with why (printed by --check). */
export const SCOPED = {
  'GCC runtime (libstdc++, libgcc)': {
    license: 'GPL-3.0-or-later WITH GCC-exception-3.1',
    why: 'linked statically into the Linux hermesc (-static-libstdc++ -static-libgcc); the GCC Runtime Library Exception covers a program compiled with GCC',
  },
  'React logo': {
    license: 'CC-BY-4.0',
    why: 'a picture on the website that refers to React, unchanged and with its source (tools/release/site-notices.ts)',
  },
  'Microsoft Visual C++ runtime': {
    license: 'LicenseRef-Microsoft-VC-Runtime',
    why: 'the Windows package carries the VC++ runtime DLLs app-local and links the static CRT into hermesc.exe: Microsoft terms, not an open source license (requires a maintainer license review before redistribution)',
  },
};

/** An SPDX expression as a tree: { or: [...] } | { and: [...] } | { id } ("/" is read as OR). */
export function parseLicense(expression) {
  const tokens = String(expression ?? '').match(/\(|\)|\/|[^\s()/]+/g) ?? [];
  let at = 0;
  const peek = () => tokens[at];
  const fail = (why) => {
    throw new Error(`license "${expression}": ${why}`);
  };
  const atom = () => {
    const t = tokens[at++];
    if (t === undefined) fail('ends early');
    if (t === '(') {
      const e = or();
      if (tokens[at++] !== ')') fail('a ( without )');
      return e;
    }
    if (/^(AND|OR|WITH|\)|\/)$/i.test(t)) fail(`unexpected ${t}`);
    if (/^with$/i.test(peek() ?? '')) {
      at++;
      const exception = tokens[at++];
      if (!exception || /^(AND|OR|\(|\)|\/)$/i.test(exception)) fail('WITH without an exception');
      return { id: `${t} WITH ${exception}` };
    }
    return { id: t };
  };
  const and = () => {
    const parts = [atom()];
    while (/^and$/i.test(peek() ?? '')) {
      at++;
      parts.push(atom());
    }
    return parts.length === 1 ? parts[0] : { and: parts };
  };
  const or = () => {
    const parts = [and()];
    while (/^(or|\/)$/i.test(peek() ?? '')) {
      at++;
      parts.push(and());
    }
    return parts.length === 1 ? parts[0] : { or: parts };
  };
  if (!tokens.length) fail('empty');
  const tree = or();
  if (at !== tokens.length) fail(`unexpected ${tokens[at]}`);
  return tree;
}

/**
 * Whether a license expression is acceptable: { ok, why }. `scoped`: a license outside ALLOWED this
 * component may use (SCOPED). A copyleft or unknown part fails unless an OR offers an allowed choice.
 */
export function checkLicense(expression, scoped?: any) {
  let tree;
  try {
    tree = parseLicense(expression);
  } catch (e) {
    return { ok: false, why: e.message };
  }
  const bad = [];
  const ok = (node) => {
    if (node.or) return node.or.some(ok);
    if (node.and) return node.and.map(ok).every(Boolean);
    if (ALLOWED.has(node.id) || node.id === scoped) return true;
    bad.push(node.id);
    return false;
  };
  return ok(tree)
    ? { ok: true }
    : {
        ok: false,
        why: `${[...new Set(bad)].join(', ')} ${bad.length === 1 ? 'is' : 'are'} not on the allowlist (tools/release/licenses.ts ALLOWED)`,
      };
}

export const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
/** A license text: bake-native's licenses/ (shipped: app outputs use them too), else tools/release/licenses/. */
export const canonical = (id) =>
  existsSync(join(repo, 'packages/cli/licenses', `${id}.txt`))
    ? canonicalLicense(id)
    : { title: `${id} (tools/release/licenses/${id}.txt)`, text: read(join(LICENSES, `${id}.txt`)) };
export const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 << 20, ...opts });
  if (r.status !== 0)
    throw new Error(
      `${cmd} ${args.join(' ')} failed: ${(r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n').slice(-3).join(' / ')}`,
    );
  return r.stdout;
};

/** The licenses an expression is used under: the first allowed choice of each OR, every part of an AND. */
export function chosenLicenses(expression, scoped?: any) {
  const allowed = (node) =>
    node.or ? node.or.some(allowed) : node.and ? node.and.every(allowed) : ALLOWED.has(node.id) || node.id === scoped;
  const pick = (node) =>
    node.or ? pick(node.or.find(allowed) ?? node.or[0]) : node.and ? node.and.flatMap(pick) : [node.id];
  try {
    return [...new Set(pick(parseLicense(expression)))];
  } catch {
    return [String(expression)];
  }
}

/**
 * MPL-2.0 (section 3.2) asks that whoever gets a binary is told how to get the source. A component used under it
 * must say so (`source`). A crate that crates.io has, unchanged, says so by itself (crates.ts); `why` explains
 * for others what is missing.
 */
export function mplProblems(
  components: NoticeComponent[],
  why: (c: NoticeComponent) => string | undefined = () => undefined,
) {
  return components
    .filter((c) => !c.source && c.license && chosenLicenses(c.license).includes('MPL-2.0'))
    .map(
      (c) =>
        `${c.name} ${c.version ?? ''} is used under MPL-2.0 and its notice does not say where its source is${why(c) ? `: ${why(c)}` : ''}`,
    );
}

/** What is wrong with the notices of `components`: a license that is not allowed, no license text, no MPL-2.0 source. */
export function componentProblems(
  components: NoticeComponent[],
  sourceMissing?: (c: NoticeComponent) => string | undefined,
) {
  const problems: string[] = [];
  for (const c of components) {
    const id = `${c.name} ${c.version ?? ''}`;
    const verdict = c.license ? checkLicense(c.license, SCOPED[c.name]?.license) : null;
    if (!verdict) problems.push(`${id}: no license declared`);
    else if (!verdict.ok) problems.push(`${id} (${c.license}): ${verdict.why}`);
    if (!c.texts.some((t) => t.text.trim()))
      problems.push(`${id}: no license text found (a LICENSE file in its source, or tools/release/licenses/)`);
  }
  return [...problems, ...mplProblems(components, sourceMissing)];
}
