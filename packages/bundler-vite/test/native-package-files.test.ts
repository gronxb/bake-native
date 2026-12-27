import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { describe, onTestFinished, test } from 'vitest';
import { buildNativeBundle } from '../src/native-build.ts';
import { browserFileOf } from '../src/plugins/package-files.ts';
import { createViteTools } from '../src/runtime.ts';

const BROWSER = `const box = document.createElement('i');\nexport const from = 'BROWSER_FILE' + box.tagName;\n`;
const plain = (name: string) => `export const from = '${name}';\n`;

type Notice = Parameters<NonNullable<Parameters<typeof buildNativeBundle>[1]['onPlainFile']>>[0];

interface App {
  target?: string;
  /** The app's own file. By default it prints `from` of the package. */
  entry?: string;
  /** `vite.resolve` of the app's config. */
  resolve?: { conditions?: string[] };
  manifest: object;
  files: Record<string, string>;
  /** Folders of the app and what each one links to, as a workspace does it. `pkg` is then in the target of its link. */
  links?: Record<string, string>;
  /** The app's folder below the temporary one. */
  app?: string;
}

const PRINT = `import { from } from 'pkg';\nglobalThis.out = from;\n`;

/** Bundles an app that has the one package `pkg`. */
async function bundle({ target = 'ios', entry = PRINT, resolve, manifest, files, links = {}, app = '.' }: App) {
  const temporary = mkdtempSync(join(tmpdir(), 'bake-package-files-'));
  onTestFinished(() => rmSync(temporary, { recursive: true, force: true }));
  const root = join(temporary, app);
  const pkg = join(root, links['node_modules/pkg'] ?? 'node_modules/pkg');
  const all = {
    'package.json': JSON.stringify({ name: 'pkg', version: '1.2.3', type: 'module', ...manifest }),
    ...files,
  };
  for (const [name, text] of Object.entries(all)) {
    mkdirSync(dirname(join(pkg, name)), { recursive: true });
    writeFileSync(join(pkg, name), text);
  }
  for (const [link, to] of Object.entries(links)) {
    mkdirSync(dirname(join(root, link)), { recursive: true });
    symlinkSync(join(root, to), join(root, link), 'junction');
  }
  const entryFile = join(root, 'entry.js');
  writeFileSync(entryFile, entry);
  const notices: Notice[] = [];
  const outputs = await buildNativeBundle((await createViteTools(resolve && { resolve })).build, {
    root,
    entryFile,
    // These pages have no renderer. The entry itself is a file that the build can find.
    rendererEntry: entryFile,
    target,
    isReact: false,
    hmr: false,
    plugins: [],
    define: {},
    onPlainFile: (notice) => notices.push(notice),
  });
  return { code: outputs.map((o) => (o.type === 'chunk' ? o.code : '')).join('\n'), notices };
}

/** The names of the files that went into a bundle, as the files say them. */
const taken = (code: string) => [...new Set(code.match(/\b[A-Z]+_FILE\b/g))].sort();

const BROWSER_FORMS: [name: string, manifest: object][] = [
  ['the `browser` condition', { exports: { '.': { browser: './browser.js', default: './plain.js' } } }],
  ['the `browser` field', { main: './plain.js', browser: './browser.js' }],
  ['a `browser` field that maps files', { main: './plain.js', browser: { './plain.js': './browser.js' } }],
];

describe('a package with a file for browsers', () => {
  for (const [name, manifest] of BROWSER_FORMS) {
    const files = { 'browser.js': BROWSER, 'plain.js': plain('PLAIN_FILE') };
    test(`${name}: a native target takes the plain file and says so`, async () => {
      for (const target of ['ios', 'android', 'mac', 'windows']) {
        const { code, notices } = await bundle({ target, manifest, files });
        assert.deepEqual(taken(code), ['PLAIN_FILE'], target);
        assert.doesNotMatch(code, /document/, target);
        assert.deepEqual(notices, [{ name: 'pkg', version: '1.2.3', file: 'plain.js', browser: 'browser.js' }]);
      }
    });
    test(`${name}: the web takes the browser file`, async () => {
      const { code, notices } = await bundle({ target: 'web', manifest, files });
      assert.deepEqual(taken(code), ['BROWSER_FILE']);
      assert.deepEqual(notices, []);
    });
  }

  test('a condition that the app sets itself still counts', async () => {
    const { code, notices } = await bundle({
      resolve: { conditions: ['browser'] },
      manifest: BROWSER_FORMS[0]![1],
      files: { 'browser.js': BROWSER, 'plain.js': plain('PLAIN_FILE') },
    });
    assert.deepEqual(taken(code), ['BROWSER_FILE']);
    assert.deepEqual(notices, []);
  });

  test('a field that replaces a file deeper in the package counts when that file is taken', async () => {
    const manifest = {
      main: './plain.js',
      browser: { './test/node.js': './test/browser.js', './lib/node.js': './lib/browser.js' },
    };
    const files = {
      'plain.js': `export { from } from './lib/node';\n`,
      'unused.js': `export const from = 'UNUSED_FILE';\n`,
      'lib/node.js': plain('PLAIN_FILE'),
      'lib/browser.js': BROWSER,
    };
    const { code, notices } = await bundle({ manifest, files });
    assert.deepEqual(taken(code), ['PLAIN_FILE']);
    assert.deepEqual(notices, [{ name: 'pkg', version: '1.2.3', file: 'lib/node.js', browser: 'lib/browser.js' }]);
    const other = await bundle({ manifest: { ...manifest, main: './unused.js' }, files });
    assert.deepEqual(other.notices, []);
  });

  test('a package.json deeper in the package does not hide its file for browsers', async () => {
    const root = mkdtempSync(join(tmpdir(), 'bake-package-files-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const pkg = join(root, 'node_modules/@scope/pkg');
    mkdirSync(join(pkg, 'esm'), { recursive: true });
    const manifest = { name: '@scope/pkg', exports: { browser: './browser.js', default: './esm/index.js' } };
    writeFileSync(join(pkg, 'package.json'), JSON.stringify(manifest));
    writeFileSync(join(pkg, 'esm/package.json'), JSON.stringify({ name: '@scope/pkg', type: 'module' }));
    writeFileSync(join(pkg, 'esm/index.js'), '');
    writeFileSync(join(root, 'app.js'), '');
    assert.deepEqual(browserFileOf(join(pkg, 'esm/index.js'), root), { name: '@scope/pkg', file: 'browser.js' });
    assert.equal(browserFileOf(join(root, 'app.js'), root), undefined);
  });

  test('its own `#` import with a file for browsers gives a notice', async () => {
    const { code, notices } = await bundle({
      manifest: {
        exports: './index.js',
        imports: { '#env': { browser: './browser.js', default: './plain.js' }, '#same': './same.js' },
      },
      files: {
        'index.js': `import { same } from '#same';\nimport { from as own } from '#env';\nexport const from = own + same;\n`,
        'same.js': `export const same = '';\n`,
        'browser.js': BROWSER,
        'plain.js': plain('PLAIN_FILE'),
      },
    });
    assert.deepEqual(taken(code), ['PLAIN_FILE']);
    assert.deepEqual(notices, [{ name: 'pkg', version: '1.2.3', file: 'plain.js', browser: 'browser.js' }]);
  });

  test('two imports of the package give one notice', async () => {
    const { notices } = await bundle({
      entry: `import { from } from 'pkg';\nimport { from as other } from 'pkg/other';\nglobalThis.out = [from, other];\n`,
      manifest: {
        exports: {
          '.': { browser: './browser.js', default: './plain.js' },
          './other': { browser: './browser.js', default: './other.js' },
        },
      },
      files: { 'browser.js': BROWSER, 'plain.js': plain('PLAIN_FILE'), 'other.js': plain('OTHER_FILE') },
    });
    assert.equal(notices.length, 1);
  });
});

const NATIVE_FORMS: [name: string, manifest: object][] = [
  [
    'the `react-native` condition',
    { exports: { '.': { browser: './browser.js', 'react-native': './native.js', default: './plain.js' } } },
  ],
  ['the `react-native` field', { main: './plain.js', browser: './browser.js', 'react-native': './native.js' }],
  ['a `react-native` field that maps files', { main: './plain.js', 'react-native': { './plain.js': './native.js' } }],
];

describe('a package with a file of its own for native apps', () => {
  const files = (native: string, more: Record<string, string> = {}) => ({
    'browser.js': BROWSER,
    'plain.js': plain('PLAIN_FILE'),
    'native.js': native,
    ...more,
  });
  const USES: [name: string, native: string, more?: Record<string, string>][] = [
    ['itself', `import { Platform } from 'react-native';\nexport const from = 'NATIVE_FILE' + Platform.OS;\n`],
    ['through a deep path', `import x from 'react-native/Libraries/x';\nexport const from = 'NATIVE_FILE' + x;\n`],
    ['with require', `const x = require('react-native');\nexport const from = 'NATIVE_FILE' + x;\n`],
    [
      'two files deep',
      `export { from } from './a';\n`,
      { 'a.js': `export * from './lib';\n`, 'lib/index.js': `export { OS as from } from 'react-native';\n` },
    ],
    [
      'through a package made for it',
      `import x from '@react-native-community/netinfo';\nexport const from = 'NATIVE_FILE' + x;\n`,
    ],
  ];
  for (const [name, manifest] of NATIVE_FORMS) {
    test(`${name}: a native target takes it, without a notice`, async () => {
      for (const target of ['ios', 'android', 'mac', 'windows']) {
        const { code, notices } = await bundle({ target, manifest, files: files(plain('NATIVE_FILE')) });
        assert.deepEqual(taken(code), ['NATIVE_FILE'], target);
        assert.deepEqual(notices, []);
      }
    });
    for (const [how, native, more] of USES) {
      test(`${name}: a native file that needs React Native ${how} is not taken`, async () => {
        assert.deepEqual(taken((await bundle({ manifest, files: files(native, more) })).code), ['PLAIN_FILE']);
      });
    }
  }

  test('an import of types, a comment and a string do not need React Native', async () => {
    const native = `import type { View } from 'react-native';
import { type Text } from 'react-native';
// import 'react-native'
export const from: View | Text | string = "from 'react-native' " + 'NATIVE_FILE';\n`;
    const manifest = { exports: { 'react-native': './native.ts', default: './plain.js' } };
    const { code } = await bundle({ manifest, files: { 'native.ts': native, 'plain.js': plain('PLAIN_FILE') } });
    assert.deepEqual(taken(code), ['NATIVE_FILE']);
  });

  test('`bake-native` comes first', async () => {
    const manifest = {
      exports: { 'react-native': './native.js', 'bake-native': './bake.js', default: './plain.js' },
    };
    const { code } = await bundle({ manifest, files: files(plain('NATIVE_FILE'), { 'bake.js': plain('BAKE_FILE') }) });
    assert.deepEqual(taken(code), ['BAKE_FILE']);
  });

  test('its own `#` imports and require calls follow the same choice', async () => {
    const { code } = await bundle({
      manifest: {
        type: 'commonjs',
        exports: { 'react-native': './native.js', default: './plain.js' },
        imports: { '#env': { 'react-native': './env-native.js', default: './env-plain.js' } },
      },
      files: {
        'native.js': `exports.from = 'NATIVE_FILE' + require('#env').from;\n`,
        'plain.js': `exports.from = 'PLAIN_FILE';\n`,
        'env-native.js': `exports.from = 'ENV_FILE';\n`,
        'env-plain.js': `exports.from = 'WRONG_FILE';\n`,
      },
    });
    assert.deepEqual(taken(code), ['ENV_FILE', 'NATIVE_FILE']);
  });

  test('a module that the field leaves out is empty', async () => {
    const { code } = await bundle({
      manifest: { main: './plain.js', 'react-native': { './node.js': false } },
      files: {
        'plain.js': `import * as node from './node.js';\nexport const from = 'PLAIN_FILE' + Object.keys(node);\n`,
        'node.js': plain('NODE_FILE'),
      },
    });
    assert.deepEqual(taken(code), ['PLAIN_FILE']);
  });

  test('an unused package without side effects stays out of the bundle', async () => {
    const { code } = await bundle({
      entry: `import { from } from 'pkg';\nglobalThis.out = 1;\n`,
      manifest: { sideEffects: false, exports: { 'react-native': './native.js', default: './plain.js' } },
      files: files(`globalThis.side = 'NATIVE_FILE';\nexport const from = 1;\n`),
    });
    assert.deepEqual(taken(code), []);
  });
});

describe('two entries of one package', () => {
  const entry = `import { set } from 'pkg';\nimport { get } from 'pkg/read';\nset('shared');\nglobalThis.out = get();\n`;
  const side = (name: string) => ({
    [`${name}/index.js`]: `import { state } from './state.js';\nexport const set = (v) => { state.value = v; };\n`,
    [`${name}/read.js`]: `import { state } from './state.js';\nexport const get = () => state.value;\n`,
    [`${name}/state.js`]: `export const state = { value: '${name}' };\n`,
  });
  const manifest = {
    exports: {
      '.': { 'react-native': './native/index.js', default: './plain/index.js' },
      './read': { 'react-native': './native/read.js', default: './plain/read.js' },
    },
  };
  const run = (code: string) => new Function('globalThis', 'exports', `${code}\nreturn globalThis.out;`)({}, {});

  test('see the same state in the native files', async () => {
    const { code } = await bundle({ entry, manifest, files: { ...side('native'), ...side('plain') } });
    assert.match(code, /value: "native"/);
    assert.equal(run(code), 'shared');
  });

  test('see the same state when one native entry needs React Native: both take the plain files', async () => {
    const files = { ...side('native'), ...side('plain') };
    files['native/read.js'] += `import 'react-native';\n`;
    const { code } = await bundle({ entry, manifest, files });
    assert.match(code, /value: "plain"/);
    assert.doesNotMatch(code, /value: "native"/);
    assert.equal(run(code), 'shared');
  });
});

// A workspace links its packages: a file of one has a real path without `node_modules`.
describe('a linked package makes one choice too', () => {
  const links = { 'node_modules/pkg': 'packages/pkg' };
  const env = {
    exports: { 'react-native': './native.js', default: './plain.js' },
    imports: { '#env': { 'react-native': './env-native.js', default: './env-plain.js' } },
  };
  const envFiles = {
    'native.js': `import { env } from '#env';\nexport const from = 'NATIVE_FILE ' + env;\n`,
    'plain.js': plain('PLAIN_FILE'),
    'env-native.js': `export const env = 'ENV_FILE';\n`,
    'env-plain.js': `export const env = 'WRONG_FILE';\n`,
  };

  test('for its own `#` imports', async () => {
    const { code } = await bundle({ links, manifest: env, files: envFiles });
    assert.deepEqual(taken(code), ['ENV_FILE', 'NATIVE_FILE']);
  });

  test('also when the app takes one of its files by path', async () => {
    const entry = `import { from } from './packages/pkg/native.js';\nglobalThis.out = from;\n`;
    const { code } = await bundle({ links, entry, manifest: env, files: envFiles });
    assert.deepEqual(taken(code), ['ENV_FILE', 'NATIVE_FILE']);
  });

  test('for a file deeper in it that the `react-native` field replaces', async () => {
    const { code } = await bundle({
      links,
      manifest: { main: './plain.js', 'react-native': { './lib/env.js': './lib/native.js' } },
      files: {
        'plain.js': `export { from } from './lib/env.js';\n`,
        'lib/package.json': '{"name":"lib","type":"module"}',
        'lib/env.js': plain('WRONG_FILE'),
        'lib/native.js': plain('NATIVE_FILE'),
      },
    });
    assert.deepEqual(taken(code), ['NATIVE_FILE']);
  });

  test('when only another linked package has it', async () => {
    const { code } = await bundle({
      links: { 'node_modules/pkg': 'packages/pkg', 'packages/pkg/node_modules/deep': 'packages/deep' },
      manifest: { exports: './index.js' },
      files: {
        'index.js': `export { from } from 'deep';\n`,
        ...Object.fromEntries(Object.entries(envFiles).map(([name, text]) => ['../deep/' + name, text])),
        '../deep/package.json': JSON.stringify({ name: 'deep', type: 'module', ...env }),
      },
    });
    assert.deepEqual(taken(code), ['ENV_FILE', 'NATIVE_FILE']);
  });

  test('and says which file it did not take', async () => {
    const { notices } = await bundle({
      links,
      manifest: { main: './plain.js', browser: { './lib/node.js': './lib/browser.js' } },
      files: {
        'plain.js': `export { from } from './lib/node.js';\n`,
        'lib/node.js': plain('PLAIN_FILE'),
        'lib/browser.js': BROWSER,
      },
    });
    assert.deepEqual(notices, [{ name: 'pkg', version: '1.2.3', file: 'lib/node.js', browser: 'lib/browser.js' }]);
  });

  test('an app in the folder of the package it links to keeps its own imports', async () => {
    const { code } = await bundle({
      app: 'example',
      links: { 'node_modules/pkg': '..' },
      entry: `import { from } from 'pkg';\nimport { from as own } from 'dep';\nglobalThis.out = [from, own];\n`,
      manifest: { main: './plain.js', 'react-native': { dep: './native.js' } },
      files: {
        'plain.js': `export { from } from 'dep';\n`,
        'native.js': plain('NATIVE_FILE'),
        'example/node_modules/dep/package.json': '{"name":"dep","type":"module","main":"index.js"}',
        'example/node_modules/dep/index.js': plain('DEP_FILE'),
      },
    });
    assert.deepEqual(taken(code), ['DEP_FILE', 'NATIVE_FILE']);
  });

  test('an own file of the app is in no package', async () => {
    const { code, notices } = await bundle({
      entry: `import { from } from './lib/node.js';\nglobalThis.out = from;\n`,
      manifest: {},
      files: {
        '../../package.json': JSON.stringify({ name: 'app', browser: { './lib/node.js': './lib/browser.js' } }),
        '../../lib/node.js': plain('PLAIN_FILE'),
      },
    });
    assert.deepEqual(taken(code), ['PLAIN_FILE']);
    assert.deepEqual(notices, []);
  });
});

test('a field can replace a module with a scheme', async () => {
  const { code } = await bundle({
    manifest: { main: './plain.js', 'react-native': { 'node:fs': './native.js' } },
    files: { 'plain.js': `export { from } from 'node:fs';\n`, 'native.js': plain('NATIVE_FILE') },
  });
  assert.deepEqual(taken(code), ['NATIVE_FILE']);
});
