// What of the upstream archive is shipped: leaves parts out, cuts their registration, and checks that
// no shipped file links to a file that is not there. Pure: works on `{ relPath, data }` entries.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';

const MODULE_LINK =
  /(?<![\w$.])(?:from|import)\s*\(?\s*["'`]([^"'`\n\\]+)["'`]|new URL\(\s*["'`]([^"'`\n\\]+)["'`]\s*,\s*import\.meta\.url/g;
const PAGE_LINK = /(?:src|href)="([^"]+)"|\bimport\s*["']([^"']+)["']/g;

const isUnder = (path, prefixes) => prefixes.some((prefix) => path === prefix || path.startsWith(prefix));

/**
 * The files the literal links of one file lead to: static and dynamic imports, `new URL(…, import.meta.url)`,
 * and `src`/`href` of a page. A link put together at run time (a template with a placeholder) is not seen.
 */
export function linksOf(relPath, text) {
  const page = relPath.endsWith('.html');
  const links = new Set();
  for (const match of text.matchAll(page ? PAGE_LINK : MODULE_LINK)) {
    const link = match[1] ?? match[2];
    if (/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(link) || link.includes('${')) continue;
    if (!page && !/^\.{0,2}\//.test(link)) continue;
    const path = link.split(/[?#]/)[0];
    links.add(path.startsWith('/') ? path.slice(1) : posix.join(posix.dirname(relPath), path));
  }
  return [...links];
}

/** Every link of the shipped files that leads to no shipped file: [{ from, to }]. */
export function unresolvedLinks(entries) {
  const shipped = new Set(entries.map((e) => e.relPath));
  const out = [];
  for (const { relPath, data } of entries) {
    if (!/\.(html|js)$/.test(relPath)) continue;
    for (const to of linksOf(relPath, data.toString('utf8'))) if (!shipped.has(to)) out.push({ from: relPath, to });
  }
  return out;
}

/** The entries to ship, from all entries of the archive. Throws one error that names every problem. */
export function stageEntries(entries, source) {
  const { excludedPrefixes = [], cuts = [], unresolvedLinks: expected = [] } = source;
  const problems = [];
  for (const prefix of excludedPrefixes)
    if (!entries.some((e) => isUnder(e.relPath, [prefix])))
      problems.push(`nothing to leave out at ${prefix}: it was moved or renamed`);

  const shipped = entries
    .filter((e) => !isUnder(e.relPath, excludedPrefixes))
    .map((entry) => {
      let text = null;
      for (const cut of cuts) {
        if (cut.file !== entry.relPath) continue;
        text ??= entry.data.toString('utf8');
        const parts = text.split(cut.code);
        if (parts.length === 2) text = parts.join('');
        else problems.push(`${cut.file} has ${cut.what} ${parts.length - 1} times, not once: its code changed`);
      }
      return text === null ? entry : { ...entry, data: Buffer.from(text, 'utf8') };
    });
  for (const cut of cuts)
    if (!shipped.some((e) => e.relPath === cut.file)) problems.push(`${cut.file} is missing: ${cut.what} was in it`);

  const dead = unresolvedLinks(shipped);
  for (const { from, to } of dead)
    if (!expected.includes(to)) problems.push(`${from} links to ${to}, which is not shipped`);
  for (const to of expected)
    if (!dead.some((link) => link.to === to))
      problems.push(`no file links to ${to} any more: remove it from unresolvedLinks`);

  if (problems.length)
    throw new Error(
      `Chromium DevTools ${source.version} does not match src/manifest.js:\n${problems.map((p) => `  - ${p}`).join('\n')}`,
    );
  return shipped;
}

/** Names what staging does with an archive, so that a folder staged by other rules is not taken for a current one. */
export function stagingId({ excludedPrefixes = [], cuts = [], unresolvedLinks: expected = [] }) {
  return createHash('sha256')
    .update(JSON.stringify([excludedPrefixes, cuts, expected]))
    .digest('hex')
    .slice(0, 12);
}
