// The rule "module-folders": a registry module never names a folder of the user itself. Without a sandbox
// the systems of a desktop answer with the user's own folders, or with one that all apps share, so
// the module asks AppDirectories (packages/codegen/src/link/app-directories.ts) for the folder of the app.
export const MODULE_FOLDERS_RULE = 'module-folders';
export const MODULE_FOLDERS_FIX =
  'A desktop app has folders of its own: ask AppDirectories.current for documents, cache, temporary or ' +
  'databases (packages/codegen/src/link/app-directories.ts). iOS and Android give each app a container, so ' +
  'a Swift module may ask the system inside #if os(iOS) or in the #else of #if os(macOS).';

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

/** The desktop lines where a module names a folder itself: [{ rule, line, column, match }] (1-based). */
export function findModuleFolderViolations(path: string, text: string) {
  const language = SOURCE.exec(path)?.[1];
  if (!language || NOT_DESKTOP_CODE.test(path)) return [];
  const code = language === 'rs' ? text.split(/^#\[cfg\(test\)\]$/m)[0]! : text;
  const lines = code.split('\n');
  const mac = language === 'swift' ? linesForMac(lines) : lines.map(() => true);
  return lines.flatMap((line, i) => {
    const found = mac[i] && !/^\s*\/\//.test(line) && (language === 'swift' ? SWIFT_FOLDER : RUST_FOLDER).exec(line);
    return found ? [{ rule: MODULE_FOLDERS_RULE, line: i + 1, column: found.index + 1, match: found[0] }] : [];
  });
}
