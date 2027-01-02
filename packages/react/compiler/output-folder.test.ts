// The checks of the built chunks find each module again when the output folder is written in another case than the
// bundler's names, as Windows allows. `windows` is an argument, so this runs on every system.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { viewCatalog } from '../../codegen/src/index.ts';
import { reactChecks } from './compiler.ts';
import { reactViewFiles } from './native-view-codegen.ts';

const slashes = (path: string) => path.replaceAll('\\', '/');
const adapter = slashes(fileURLToPath(new URL('../src', import.meta.url)));
const unknownTag = `import { createElement } from 'react';\nexport const A = () => createElement('typo');\n`;

function project(files: Record<string, string> = {}, folder = 'app') {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'bake-output-folder-')));
  onTestFinished(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, folder);
  mkdirSync(join(root, 'native/views'), { recursive: true });
  mkdirSync(join(root, 'src'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
  return root;
}

function vlq(value: number): string {
  let rest = value < 0 ? (-value << 1) | 1 : value << 1;
  let out = '';
  do {
    out += 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'[(rest & 31) | (rest > 31 ? 32 : 0)];
    rest >>>= 5;
  } while (rest);
  return out;
}

/** A source map in which every letter of every source is in the output. */
function mapped(sources: string[], sourcesContent: string[]) {
  let [lastRow, lastColumn] = [0, 0];
  const segments = sourcesContent.flatMap((text, source) =>
    text.split('\n').flatMap((line, row) =>
      Array.from({ length: line.length }, (_, column) => {
        const segment = vlq(1) + vlq(source && !row && !column ? 1 : 0) + vlq(row - lastRow) + vlq(column - lastColumn);
        [lastRow, lastColumn] = [row, column];
        return segment;
      }),
    ),
  );
  return { version: 3, sources, sourcesContent, names: [], mappings: segments.join(',') };
}

/** What the checks say about `modules` (names of the bundler) in a chunk in the folder `dir`, written as `written`. */
async function check(
  root: string,
  modules: Record<string, string>,
  { dir = join(root, 'dist'), written = dir.toUpperCase(), catalog = [] as any[], windows = true } = {},
) {
  const checks = reactChecks(root, 'web', catalog, windows);
  const ids = Object.keys(modules);
  for (const id of ids) checks.plugin.transform.handler(modules[id], id);
  const sources = ids.map((id) => relative(join(dir, 'assets'), id));
  const chunk = {
    type: 'chunk',
    fileName: 'assets/app.js',
    map: mapped(sources, Object.values(modules)),
    get moduleIds(): string[] {
      throw new Error('a call into the bundler for names that it gave already');
    },
  };
  const bundler = {
    getModuleInfo: (id: string) => ({ importers: id === ids[0] ? ids.slice(1) : [] }),
    resolve: async (name: string) => (name.endsWith('/Clip.js') ? { id: ids[0] } : null),
  };
  await checks.plugin.generateBundle.call(bundler, { dir: written }, { 'app.js': chunk });
  return { ...checks, found: checks.errors.map((e: any) => `${e.id} ${e.file}:${e.line}`) };
}

/** An app with the view `Clip`, which has a web side or not, and a screen that uses it with a wrong prop. */
function clip(web: boolean, folder?: string) {
  const spec = {
    format: 1,
    kind: 'view',
    name: 'Clip',
    doc: 'A clip.',
    size: 'css',
    props: { source: { type: 'string' } },
  };
  const screen = `import { Clip } from '../native/views/Clip.js';\nexport const App = () => <Clip sauce="a" />;\n`;
  const root = project({ 'native/views/Clip.view.json': JSON.stringify(spec), 'src/App.tsx': screen }, folder);
  const io = {
    readFile: (f: string) => readFileSync(f, 'utf8'),
    listDir: () => ['Clip.view.json'],
    exists: () => true,
  };
  const catalog = viewCatalog(root, { support: {}, packageRoot: root, ...io } as any);
  const source = reactViewFiles((catalog[0] as any).spec, {
    source: 'Clip.view.json',
    web: './Clip.web.js',
    targets: web ? undefined : ['ios'],
  })[0].text;
  const id = (file: string) => (folder ? join(root, file) : slashes(join(root, file)));
  const modules = { [id('native/views/Clip.js')]: source, [id('src/App.tsx')]: screen };
  return { root, modules, catalog };
}

test('a module of @bake-native/react is not checked as one of the app', async () => {
  const modules = { [`${adapter}/primitives.js`]: unknownTag };
  // The bundler's folder is beside the package, so the whole path to it has the other spelling.
  assert.deepEqual((await check(project(), modules, { dir: join(adapter, '../dist') })).found, []);
});

test('the events of the components in @bake-native/react/ui count', async () => {
  const modules = { [`${adapter}/ui/slider.js`]: `import 'react/jsx-runtime';\nexport const a = { onPress: 1 };\n` };
  const { events, found } = await check(project(), modules, { dir: join(adapter, '../dist') });
  assert.deepEqual([[...events], found], [['click'], []]);
});

test('a generated view is found, and so is the screen that uses it', async () => {
  const withWeb = clip(true);
  assert.deepEqual((await check(withWeb.root, withWeb.modules, withWeb)).found, ['view-prop src/App.tsx:2']);
  const nativeOnly = clip(false);
  const { found } = await check(nativeOnly.root, nativeOnly.modules, nativeOnly);
  assert.deepEqual(found, ['view-prop src/App.tsx:2', 'view-web src/App.tsx:2']);
});

test('a file beside a generated view whose name differs only in case is checked as itself', async () => {
  const { root, modules, catalog } = clip(true);
  const other = slashes(join(root, 'native/views/clip.js'));
  const { found } = await check(root, { ...modules, [other]: unknownTag }, { catalog, written: join(root, 'dist') });
  assert.deepEqual(found.toSorted(), ['element-unknown native/views/clip.js:2', 'view-prop src/App.tsx:2']);
});

test('an error names the file as the bundler does', async () => {
  const root = project();
  const modules = { [slashes(join(root, 'src/App.tsx'))]: unknownTag };
  assert.deepEqual((await check(root, modules)).found, ['element-unknown src/App.tsx:2']);
});

// On Windows a `\` cannot be in a name.
test.skipIf(process.platform === 'win32')('a backslash in the name of a folder is a letter', async () => {
  const plain = { root: project({}, 'a\\b'), modules: {}, catalog: [] as any[] };
  plain.modules = { [join(plain.root, 'src/App.tsx')]: unknownTag };
  const answers = [
    [plain, ['element-unknown src/App.tsx:2']],
    [clip(true, 'a\\b'), ['view-prop src/App.tsx:2']],
  ] as const;
  for (const [app, expected] of answers) {
    const options = { written: join(app.root, 'dist'), windows: false, catalog: app.catalog };
    assert.deepEqual((await check(app.root, app.modules, options)).found, expected);
  }
});
