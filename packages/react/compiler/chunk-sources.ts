/**
 * Gives a file the name that the bundler has for its module, one of `ids`. The path of a source in a built chunk comes
 * from the output folder, so it has the spelling of that folder. Windows takes `c:\App` and `C:\app` for the same
 * folder, but the checks compare names letter by letter. Elsewhere (`windows` is false) a path is its own name: two
 * spellings are two files there, and a `\` is a letter.
 */
export function moduleNames(ids: Iterable<string>, windows: boolean): (path: string) => string {
  if (!windows) return (path) => path;
  const slashes = (path: string) => path.replaceAll('\\', '/');
  // By the name in lower case. Null: two modules have it, because a folder on Windows can also be set to tell
  // `a.js` from `A.js`. Then a file keeps its own spelling.
  const names = new Map<string, string | null>();
  for (const id of ids) {
    const key = slashes(id).toLowerCase();
    names.set(key, names.has(key) ? null : slashes(id));
  }
  return (path) => names.get(slashes(path).toLowerCase()) ?? slashes(path);
}
