// The third-party inventory of @bake-native/debugger-frontend: the components of
// devtools-frontend-list.ts, and a check of that list against the staged files (dist/front_end).
//
// The check fails when
// - a folder of third_party/ is on no component's list, or a listed place is gone,
// - a listed version or a listed piece of code is not in the file,
// - a file carries a license comment, or code of a package in KNOWN_CODE, that no component covers,
// - a part that is left out (packages/debugger-frontend/src/manifest.js) is there, or a file links to one.
//
// Its limit: it knows a package only by its folder, by a license comment, or by a text in KNOWN_CODE. A package
// that upstream bundles into its own code, minified, without a comment and not in KNOWN_CODE, is not seen.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UPSTREAM_SOURCE } from '../../packages/debugger-frontend/src/manifest.js';
import { unresolvedLinks } from '../../packages/debugger-frontend/src/staging.js';
import type { NoticeComponent } from '../../packages/cli/src/notices.ts';
import { FRONTEND_COMPONENTS, KNOWN_CODE, UPSTREAM_COMMIT, type FrontendComponent } from './devtools-frontend-list.ts';

const TEXT_FILE = /\.(js|html|css|svg|md)$/;
/** A comment that names an owner or a license. */
const LICENSE_COMMENT =
  /(?:Copyright (?:\(c\)|©|\d{4}|The )|\(c\) \d{4}|SPDX-License-Identifier|@license|@preserve|(?:MIT|Apache|GNU|Mozilla Public) License)[^\n]{0,80}/gi;
/** The owners of DevTools itself, whose license is CHROMIUM_DEVTOOLS_LICENSE.txt. */
const DEVTOOLS_OWNER = /The Chromium Authors|Google Inc|Meta Platforms/;

/** How a comment names a license without naming an owner. */
const LICENSE_NAMES: Record<string, RegExp> = {
  'Apache-2.0': /^(Apache License|SPDX-License-Identifier: Apache-2\.0)/,
  'BSD-3-Clause': /^SPDX-License-Identifier: BSD-3-Clause/,
};

export interface StagedFile {
  relPath: string;
  data: Buffer;
}

const covers = (c: Pick<FrontendComponent, 'in'>, path: string) =>
  c.in.some((place) => (place.endsWith('/') ? path.startsWith(place) : path === place));

/** What is wrong with `components` as the third-party list of the staged `files`. */
export function frontendProblems(
  files: StagedFile[],
  components: FrontendComponent[] = FRONTEND_COMPONENTS,
  source: Pick<typeof UPSTREAM_SOURCE, 'excludedPrefixes' | 'unresolvedLinks'> = UPSTREAM_SOURCE,
): string[] {
  const problems = new Set<string>();
  const texts = new Map(
    files.filter((f) => TEXT_FILE.test(f.relPath)).map((f) => [f.relPath, f.data.toString('utf8')]),
  );

  for (const folder of new Set(files.map((f) => f.relPath.match(/^third_party\/[^/]+/)?.[0]).filter(Boolean)))
    if (!components.some((c) => c.in.some((place) => place.startsWith(`${folder}/`))))
      problems.add(`${folder} is on no list: add what is in it to tools/release/devtools-frontend-list.ts`);

  for (const c of components) {
    for (const place of c.in)
      if (!files.some((f) => covers({ in: [place] }, f.relPath)))
        problems.add(`${c.name}: ${place} is gone: remove or move its entry`);
    const code = [...texts].filter(([path]) => covers(c, path)).map(([, text]) => text);
    if (c.stated && !code.some((text) => text.includes(c.stated.text)))
      problems.add(`${c.name}: the code does not state version ${c.stated.version} any more`);
    if (c.sign && !code.some((text) => text.includes(c.sign)))
      problems.add(`${c.name}: "${c.sign}" is not in ${c.in.join(', ')} any more: is it still there?`);
  }

  for (const [path, text] of texts) {
    for (const { name, code } of KNOWN_CODE)
      if (code.test(text) && !components.some((c) => name.test(c.name) && covers(c, path)))
        problems.add(`${path} contains ${name.source.replace(/[\\^$]/g, '')}, which no entry covers`);
    const covering = components.filter((c) => covers(c, path));
    for (const [comment] of text.matchAll(LICENSE_COMMENT)) {
      const known =
        DEVTOOLS_OWNER.test(comment) ||
        /^@(license|preserve)\s*$/i.test(comment) ||
        // Inside a listed bundle: Google's own projects, a license of an entry, or an owner an entry names.
        (covering.length > 0 && /Google LLC/.test(comment)) ||
        covering.some((c) => LICENSE_NAMES[c.license]?.test(comment)) ||
        covering.some((c) => c.sign && comment.includes(c.sign));
      if (!known) problems.add(`${path} has a license comment that no entry covers: ${comment.trim()}`);
    }
  }

  for (const { relPath } of files)
    if (source.excludedPrefixes.some((prefix) => relPath.startsWith(prefix)))
      problems.add(`${relPath} is shipped again: packages/debugger-frontend/src/manifest.js leaves it out`);
  for (const { from, to } of unresolvedLinks(files))
    if (!source.unresolvedLinks?.includes(to)) problems.add(`${from} links to ${to}, which is not shipped`);
  return [...problems];
}

/** How a component's version is given: what the code states, else that it does not and what upstream lists. */
export const versionLabel = ({ stated, listed, evidence }: Pick<FrontendComponent, 'stated' | 'listed' | 'evidence'>) =>
  stated?.version ??
  (evidence ? `(version not stated; ${evidence})` : undefined) ??
  `(version not stated; upstream commit ${UPSTREAM_COMMIT.slice(0, 12)}${listed ? ` lists ${listed}` : ''})`;

function stagedFiles(dir: string, under = ''): StagedFile[] {
  return readdirSync(join(dir, under), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? stagedFiles(dir, `${under}${e.name}/`)
      : [{ relPath: `${under}${e.name}`, data: readFileSync(join(dir, under, e.name)) }],
  );
}

/** The components in the package at `dir`, and the problems with the list. `text(id)` reads a license text. */
export function frontendInventory(
  dir: string,
  text: (id: string | { canonical: string }) => { title: string; text: string },
): { components: NoticeComponent[]; problems: string[] } {
  const frontend = join(dir, 'dist/front_end');
  const problems = existsSync(join(frontend, UPSTREAM_SOURCE.defaultEntrypoint))
    ? frontendProblems(stagedFiles(frontend))
    : ['dist/front_end is missing (build it: pnpm --filter @bake-native/debugger-frontend build)'];
  const components = FRONTEND_COMPONENTS.map((c) => ({
    name: c.name,
    version: versionLabel(c),
    license: c.license,
    url: c.url,
    where: c.in.map((place) => `dist/front_end/${place}`),
    texts: [
      ...(c.owners
        ? [{ title: 'Copyright lines at the top of its sources, which minifying removed', text: c.owners.join('\n') }]
        : []),
      ...c.texts.map(text),
    ],
  }));
  return { components, problems: problems.map((p) => `@bake-native/debugger-frontend: ${p}`) };
}
