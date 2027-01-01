import nodePath from 'node:path';

const slashes = (path: string) => path.replaceAll('\\', '/');

/**
 * Names the sources in the map of a chunk in `dir` as the bundler names its modules (`ids`). The map has only the
 * way from `dir` to each source, so a source has the spelling of `dir`. Windows takes `c:\App` and `C:\app` for the
 * same folder, but the checks compare names letter by letter.
 */
export function chunkSources(ids: Iterable<string>, dir: string, path: typeof nodePath = nodePath) {
  const names = path.sep === '\\' ? new Set([...ids].map(slashes)) : new Set<string>();
  // By the name in lower case. Null: two modules have it, because a folder on Windows can also be set to tell
  // `a.js` from `A.js`.
  const folded = new Map<string, string | null>();
  for (const name of names) folded.set(name.toLowerCase(), folded.has(name.toLowerCase()) ? null : name);
  return (source: string): string => {
    const file = slashes(path.resolve(dir, source));
    return names.has(file) ? file : (folded.get(file.toLowerCase()) ?? file);
  };
}
