import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseCssContext } from '../src/migrate-css-context.ts';
import { migratePrimitives } from '../src/migrate-primitives.ts';

const ignored = new Set(['node_modules', 'dist', 'build', 'coverage', 'out', 'vendor']);
const sourceFile = (file: string) => /\.(?:[jt]sx?|tsrx)$/.test(file) && !file.endsWith('.d.ts');
const PROJECT_SHEETS = new Set(['styles.css', 'tailwind.css', 'index.css', 'globals.css', 'app.css']);

function* sources(dir: string): Generator<string> {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (item.name.startsWith('.') || item.isSymbolicLink()) continue;
    const file = join(dir, item.name);
    if (item.isDirectory() && !ignored.has(item.name)) yield* sources(file);
    if (item.isFile() && (sourceFile(file) || file.endsWith('.css'))) yield file;
  }
}

function importedCssFiles(sourcePath: string, source: string, sheetMap: Map<string, string>): string[] {
  const found: string[] = [];
  const dir = dirname(sourcePath);
  for (const match of source.matchAll(/import\s+(?:[^'"]*from\s+)?['"](\.[^'"]+\.css)['"]/g)) {
    const resolved = resolve(dir, match[1]);
    if (sheetMap.has(resolved)) found.push(resolved);
  }
  return found;
}

function isSubpath(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !rel.startsWith('/');
}

export function migrateCommand(root: string, write: boolean) {
  const info = lstatSync(root);
  if (!info.isDirectory() && !(info.isFile() && sourceFile(root)))
    throw new Error('Expected a source file or directory.');
  const base = info.isDirectory() ? root : dirname(root);
  let converted = 0,
    flagged = 0,
    scanned = 0;
  const paths = info.isDirectory() ? [...sources(root)] : [root];
  const sheets = new Set(paths.filter((path) => path.endsWith('.css')));
  const sheetContents = new Map<string, string>();
  const resolvedSheetMap = new Map<string, string>();
  for (const sheetPath of sheets) {
    const content = readFileSync(sheetPath, 'utf8');
    sheetContents.set(sheetPath, content);
    resolvedSheetMap.set(resolve(sheetPath), sheetPath);
  }
  const projectContextSheets = [...sheets].filter((sheetPath) => {
    const rel = relative(base, sheetPath).replaceAll('\\', '/');
    const name = rel.split('/').pop() ?? '';
    return PROJECT_SHEETS.has(name) && rel.split('/').length <= 2;
  });
  const views = paths.filter((path) => /\.(?:[jt]sx|tsrx)$/.test(path));
  for (const path of paths) {
    if (sheets.has(path)) continue;
    const file = relative(base, path).replaceAll('\\', '/');
    const source = readFileSync(path, 'utf8');
    const sheet = join(dirname(path), 'styles.css');
    const sheetRaw = sheets.has(sheet) ? sheetContents.get(sheet) : undefined;
    const dirHasOtherViews = views.some(
      (v) => v !== path && (dirname(v) === dirname(path) || isSubpath(dirname(path), v)),
    );
    const writableSingleSheet =
      path.endsWith('.tsrx') && sheetRaw !== undefined && !dirHasOtherViews && !parseCssContext(sheetRaw).hasTailwind;
    const css = writableSingleSheet ? sheetRaw : undefined;

    const contextParts: string[] = [];
    const seenContext = new Set<string>();
    const addContextSheet = (sheetPath: string) => {
      if (writableSingleSheet && sheetPath === sheet) return;
      if (seenContext.has(sheetPath)) return;
      seenContext.add(sheetPath);
      const text = sheetContents.get(sheetPath);
      if (text) contextParts.push(text);
    };
    for (const projectSheet of projectContextSheets) addContextSheet(projectSheet);
    if (sheets.has(sheet)) addContextSheet(sheet);
    for (const imported of importedCssFiles(path, source, resolvedSheetMap)) {
      const actual = resolvedSheetMap.get(imported);
      if (actual) addContextSheet(actual);
    }
    const contextCss = contextParts.length ? contextParts.join('\n') : undefined;

    const result = migratePrimitives(file, source, css, contextCss ? { contextCss } : undefined);
    if (result.css !== undefined && result.css !== css) {
      console.log(relative(base, sheet) + '  layout defaults');
      if (write) writeFileSync(sheet, result.css);
    }
    scanned++;
    converted += result.converted;
    flagged += result.flags.length;
    if (result.converted) {
      console.log(file + '  ' + result.converted + (result.converted === 1 ? ' element' : ' elements'));
      if (write) writeFileSync(path, result.code);
    }
    for (const flag of result.flags) console.log(flag.file + ':' + flag.line + '  ' + flag.message);
  }
  const mode = write ? 'Write mode' : 'Dry run';
  const files = scanned === 1 ? '1 file' : scanned + ' files';
  console.log(`${mode} | ${files} | ${converted} converted | ${flagged} flagged`);
}
