import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { migratePrimitives } from '../src/migrate-primitives.ts';

const ignored = new Set(['node_modules', 'dist', 'build', 'coverage', 'out', 'vendor']);
const sourceFile = (file: string) => /\.(?:[jt]sx?|tsrx)$/.test(file) && !file.endsWith('.d.ts');

function* sources(dir: string): Generator<string> {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    if (item.name.startsWith('.') || item.isSymbolicLink()) continue;
    const file = join(dir, item.name);
    if (item.isDirectory() && !ignored.has(item.name)) yield* sources(file);
    if (item.isFile() && (sourceFile(file) || item.name === 'styles.css')) yield file;
  }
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
  const views = paths.filter((path) => /\.(?:[jt]sx|tsrx)$/.test(path));
  for (const path of paths) {
    if (sheets.has(path)) continue;
    const file = relative(base, path).replaceAll('\\', '/');
    const sheet = join(dirname(path), 'styles.css');
    const css =
      path.endsWith('.tsrx') && sheets.has(sheet) && !views.some((v) => v !== path && dirname(v) === dirname(path))
        ? readFileSync(sheet, 'utf8')
        : undefined;
    const result = migratePrimitives(file, readFileSync(path, 'utf8'), css);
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
