import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';

const { parseSync } = createRequire(new URL('../../../packages/compiler/package.json', import.meta.url))(
  '@tsrx/oxc/parser',
);
const postcss = createRequire(import.meta.resolve('vite'))('postcss');
const extensions = ['.tsrx', '.tsx', '.ts', '.jsx', '.js'];

// An @import following a comment is still part of the prelude. Putting a rule before it
// makes the web build drop the import.
export function insertVariantCss(base: string, rules: string) {
  if (!/@import\b/i.test(base)) return rules + base;
  const sheet = postcss.parse(base);
  const last = sheet.nodes.findLast((node: { name?: string }) => node.name?.toLowerCase() === 'import');
  if (!last) return rules + base;
  sheet.insertAfter(last, rules);
  return sheet.toString();
}

function localFile(path: string, isFile: (file: string) => boolean) {
  if (extname(path))
    return (path.endsWith('.css') || extensions.includes(extname(path))) && isFile(path) ? path : undefined;
  for (const base of [path, join(path, 'index')]) {
    for (const ext of extensions) if (isFile(base + ext)) return base + ext;
  }
}

function mapImports(file: string, source: string, visit: (specifier: string) => string) {
  if (file.endsWith('.css')) {
    if (!/@import\b/i.test(source)) return source;
    const sheet = postcss.parse(source, { from: file });
    sheet.walkAtRules(/^import$/i, (rule: { params: string }) => {
      rule.params = rule.params.replace(/^(?:url\(\s*)?(?:(['"])(.*?)\1|([^\s)]+))/i, (match, _, quoted, bare) => {
        const path = quoted ?? bare;
        if (!path.endsWith('.css') || /^(?:[a-z]+:|\/)/i.test(path)) return match;
        // CSS also resolves bare filenames relative to the importing stylesheet.
        const local = path.startsWith('.') ? path : './' + path;
        const mapped = visit(local);
        return mapped === local ? match : match.replace(path, () => mapped);
      });
    });
    return sheet.toString();
  }

  const { program } = parseSync(file, source);
  const edits = [];
  for (const node of program.body) {
    if (!node.source || node.importKind === 'type' || node.exportKind === 'type') continue;
    const { value, start, end } = node.source;
    const path = visit(value);
    if (path !== value) edits.push({ start, end, path });
  }
  for (const { start, end, path } of edits.reverse()) {
    source = source.slice(0, start) + JSON.stringify(path) + source.slice(end);
  }
  return source;
}

// Keep the import graph intact so the bundler owns ordering and CSS conditions. Shared files
// live under src too: makeVariant clears it on regeneration and stampInputs hashes it per target.
export function stageVariantImports(project: string, root: string, entries: string[]) {
  const seen = new Set<string>();
  // Resolve against the patched copy, including files supplied only by the variant.
  function input(file: string) {
    const path = relative(project, file);
    return path.startsWith('src' + sep) ? join(root, path) : file;
  }
  const isFile = (file: string) => statSync(input(file), { throwIfNoEntry: false })?.isFile() ?? false;

  function stage(file: string): string {
    const from = input(file);
    const parts = relative(project, file).split(sep);
    const target =
      from !== file
        ? from
        : join(root, 'src/parity5-imports', ...parts.map((part) => (part === '..' ? '_parent' : part)));
    if (seen.has(file)) return target;
    seen.add(file);

    const source = readFileSync(from, 'utf8');
    const updated = mapImports(file, source, (specifier) => {
      if (!/^\.\.?\//.test(specifier)) return specifier;
      const dependency = localFile(resolve(dirname(file), specifier), isFile);
      if (!dependency) return specifier;
      const copied = stage(dependency);
      if (resolve(dirname(target), relative(dirname(file), dependency)) === copied) return specifier;
      const path = relative(dirname(target), copied).split(sep).join('/');
      return path.startsWith('../') ? path : './' + path;
    });
    if (target !== from || updated !== source) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, updated);
    }
    return target;
  }
  for (const entry of entries) stage(resolve(project, relative(root, entry)));
}
