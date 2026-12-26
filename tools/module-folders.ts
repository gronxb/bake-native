// The rule "module-folders": a registry module never names a folder of the user itself. Without a sandbox
// the systems of a desktop answer with the user's own folders, or with one that all apps share, so
// the module asks AppDirectories (packages/codegen/src/link/app-directories.ts) for the folder of the app.
export const MODULE_FOLDERS_RULE = 'module-folders';
export const MODULE_FOLDERS_FIX =
  'A desktop app has folders of its own: ask AppDirectories.current for documents, cache, temporary or ' +
  'databases (packages/codegen/src/link/app-directories.ts). iOS and Android give each app a container, so ' +
  'a Swift module may ask the system inside #if os(iOS) or in the #else of #if os(macOS).';

/** Modules that still choose a folder. An entry whose file names none fails the check, so the list only shrinks. */
export const MODULES_WITH_OWN_FOLDERS = new Set([
  'registry/modules/activity-result/ActivityResult.mac.swift',
  'registry/modules/activity-result/activity_result.rs',
  'registry/modules/audio/Audio.swift',
  'registry/modules/audio/audio.rs',
  'registry/modules/kv-storage/kv_storage.rs',
]);

const SOURCE = /^registry\/modules\/.+\.(swift|rs)$/;
const NOT_DESKTOP_CODE = /\.ios\.swift$|Tests?\.swift$|_test\.rs$|\/tests\//;
const SWIFT_FOLDER =
  /(?<!\bself)\.(?:documents?|caches|applicationSupport|library|downloads|desktop|temporary|itemReplacement)Directory\b|\bNS(?:Temporary|Home)Directory\b|\bhomeDirectoryForCurrentUser\b|\bNSSearchPathForDirectoriesInDomains\b/;
const RUST_FOLDER =
  /\btemp_dir\(|\bhome_dir\(|"(?:LOCALAPPDATA|APPDATA|USERPROFILE|HOME|TEMP|TMP|TMPDIR)"|\bSHGetKnownFolderPath/;

/** The lines of a Swift file that a Mac compiles: `true` for each such line. */
function linesForMac(lines: readonly string[]): boolean[] {
  const open: { mac: boolean; taken: boolean }[] = [];
  return lines.map((line) => {
    const [, word, condition = ''] = line.match(/^\s*#(if|elseif|else|endif)\b\s*(.*)$/) ?? [];
    const top = open.at(-1);
    if (word === 'if' || word === 'elseif') {
      const never = /^(os\(iOS\)|!os\(macOS\)|canImport\(UIKit\))\s*$/.test(condition);
      const always = /^(os\(macOS\)|!os\(iOS\))\s*$/.test(condition);
      if (word === 'if') open.push({ mac: !never, taken: always });
      else if (top) Object.assign(top, { mac: !never && !top.taken, taken: top.taken || always });
    } else if (word === 'else' && top) top.mac = !top.taken;
    else if (word === 'endif') open.pop();
    return open.every((block) => block.mac);
  });
}

/** Where a module names a folder itself, or an entry of the list above that is no longer true (1-based). */
export function findModuleFolderViolations(path: string, text: string) {
  const found = findNamedFolders(path, text);
  if (!MODULES_WITH_OWN_FOLDERS.has(path)) return found.map((at) => ({ rule: MODULE_FOLDERS_RULE, ...at }));
  if (found.length) return [];
  return [
    {
      rule: MODULE_FOLDERS_RULE,
      line: 1,
      column: 1,
      match: 'names no folder: remove it from MODULES_WITH_OWN_FOLDERS',
    },
  ];
}

/** The desktop lines that name one: [{ line, column, match }] (1-based). */
export function findNamedFolders(path: string, text: string): { line: number; column: number; match: string }[] {
  const language = SOURCE.exec(path)?.[1];
  if (!language || NOT_DESKTOP_CODE.test(path)) return [];
  const code = language === 'rs' ? text.split(/^#\[cfg\(test\)\]$/m)[0]! : text;
  const lines = code.split('\n');
  const mac = language === 'swift' ? linesForMac(lines) : lines.map(() => true);
  return lines.flatMap((line, i) => {
    const found = mac[i] && !/^\s*\/\//.test(line) && (language === 'swift' ? SWIFT_FOLDER : RUST_FOLDER).exec(line);
    return found ? [{ line: i + 1, column: found.index + 1, match: found[0] }] : [];
  });
}
