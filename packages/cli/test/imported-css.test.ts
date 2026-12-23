// Every stylesheet that ends up in the app is checked, however it gets in: an `@import` (of a file,
// of a package, nested, in a layer, behind a media query), a dependency's JavaScript, a CSS module
// and its `composes`, or a language Vite compiles to CSS. An error names the file and the line the
// rule is written on, once.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { buildNativeSources } from '../src/build-sources.ts';
import { loadBuildTools } from '../src/build-tools.ts';
import { buildWeb } from '../src/build-web.ts';
import { preflight } from '../src/build.ts';
import { type NativeDevState } from '../src/build-hmr.ts';
import { createNativeHmrGraph, tryIncrementalNativeHmr } from '../src/native-hmr-incremental.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const NATIVE = ['ios', 'android', 'mac', 'windows'] as const;
const DASHED = 'css-border-style';

type Files = Record<string, string>;
/** A stylesheet whose rule on line 3 has a border no native target draws. */
const dashed = (name: string) => `/* ${name} */\n\n.${name} { border: 1px dashed red; }\n`;

/** How a stylesheet gets into the app: the files, and where the error must point. */
const ENTRIES: Record<string, { js?: string; files: Files; at: string }> = {
  'imported by the app': {
    js: `import './direct.css';`,
    files: { 'src/direct.css': dashed('direct') },
    at: 'src/direct.css:3',
  },
  '@import of a file': {
    js: `import './local.css';`,
    files: { 'src/local.css': `@import './local-b.css';\n.ok { color: red; }\n`, 'src/local-b.css': dashed('local') },
    at: 'src/local-b.css:3',
  },
  '@import of a package': {
    js: `import './package.css';`,
    files: { 'src/package.css': `@import 'theme/theme.css';\n`, 'node_modules/theme/theme.css': dashed('package') },
    at: 'node_modules/theme/theme.css:3',
  },
  'nested @import': {
    js: `import './outer.css';`,
    files: {
      'src/outer.css': `@import './nested/middle.css';\n`,
      'src/nested/middle.css': `@import './inner.css';\n.ok { color: red; }\n`,
      'src/nested/inner.css': dashed('nested'),
    },
    at: 'src/nested/inner.css:3',
  },
  '@import with a media query': {
    js: `import './media.css';`,
    files: { 'src/media.css': `@import './media-b.css' (min-width: 100px);\n`, 'src/media-b.css': dashed('media') },
    at: 'src/media-b.css:3',
  },
  "a dependency's JavaScript": {
    js: `import 'widget';`,
    files: {
      'node_modules/widget/index.js': `import './widget.css';\n`,
      'node_modules/widget/widget.css': dashed('widget'),
    },
    at: 'node_modules/widget/widget.css:3',
  },
  'a CSS module': {
    js: `import plain from './plain.module.css';\nglobalThis.plain = plain;`,
    files: { 'src/plain.module.css': dashed('plain') },
    at: 'src/plain.module.css:3',
  },
  '@import in a CSS module': {
    js: `import card from './card.module.css';\nglobalThis.card = card;`,
    files: {
      'src/card.module.css': `@import './card-b.css';\n.ok { color: red; }\n`,
      'src/card-b.css': dashed('card'),
    },
    at: 'src/card-b.css:3',
  },
  'composes in a CSS module': {
    js: `import chip from './chip.module.css';\nglobalThis.chip = chip;`,
    files: { 'src/chip.module.css': `.ok { composes: chip from './chip-b.css'; }\n`, 'src/chip-b.css': dashed('chip') },
    // The bundler keeps no source for a composed rule: the error is at the `composes` and names the file.
    at: 'src/chip.module.css:1',
  },
  'a .pcss file': { js: `import './post.pcss';`, files: { 'src/post.pcss': dashed('post') }, at: 'src/post.pcss:3' },
};

/** `layer()` on its own: a stylesheet with a layer is lowered, and lowering has its own check. */
const LAYER = {
  js: `import './layer.css';`,
  files: { 'src/layer.css': `@import './layer-b.css' layer(theme);\n`, 'src/layer-b.css': dashed('layer') },
  at: 'src/layer-b.css:3',
};

const RENDERERS = {
  react: {
    'src/App.tsx': `import { Text } from '@bake-native/react';\nimport './all.js';\nexport const App = () => <Text>x</Text>;\n`,
  },
  octane: {
    'src/App.tsrx': `import { Text } from '@bake-native/octane';\nimport './all.js';\nexport function App() @{ <Text>{'x'}</Text> }\n`,
  },
  // No framework and no renderer package: the entry is the app.
  plain: { '.bake/native-entry.js': `import '../src/all.js';\n` },
} satisfies Record<string, Files>;
type Renderer = keyof typeof RENDERERS;

function write(root: string, files: Files) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
}

function project(renderer: Renderer, files: Files, js: string): string {
  const root = mkdtempSync(join(tmpdir(), 'bake-imported-css-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  mkdirSync(join(root, 'node_modules'));
  for (const name of readdirSync(join(repo, 'node_modules')))
    symlinkSync(join(repo, 'node_modules', name), join(root, 'node_modules', name), 'junction');
  write(root, {
    'package.json': '{"name":"imported-css","private":true,"type":"module"}',
    ...RENDERERS[renderer],
    'src/all.js': js,
    ...files,
  });
  return root;
}

/** The last build's error, for its messages. */
let failure: any;
const located = (e: any): string[] => {
  if (!Array.isArray(e.errors)) throw e;
  failure = e;
  return e.errors.map((f: any) => `${f.rule} ${f.loc.file.replaceAll('\\', '/')}:${f.loc.line}`).sort();
};

const options = (root: string, target: string, vite?: object) => ({
  ...(vite && { vite }),
  command: 'build',
  root,
  targets: [target],
  hermesc: null,
  hermescFlags: '-O0',
  aotCheck: true,
  bake: false,
  viewport: '393x852',
  json: true,
  locales: [],
  styles: [],
  out: join(root, '.bake/out'),
});

async function build(root: string, renderer: Renderer, target: string, vite?: object): Promise<void> {
  const opts = options(root, target, vite);
  if (renderer === 'plain') {
    const { build, parseAst, postcss } = await loadBuildTools(repo, 'octane');
    await buildNativeSources(opts, join(root, '.bake'), target, { build, parseAst, postcss });
    return;
  }
  const pre = await preflight(opts);
  assert.equal(pre.report.ok, true, JSON.stringify(pre.report));
  const all = { ...opts, ...pre.opts };
  if (target === 'web') await buildWeb(all, pre.gen, pre.tools);
  else await buildNativeSources(all, pre.gen, target, pre.tools);
}

/** What the build for `target` reports: `<rule> <file>:<line>`. */
async function findings(root: string, renderer: Renderer, target: string, vite?: object): Promise<string[]> {
  try {
    await build(root, renderer, target, vite);
    return [];
  } catch (e) {
    return located(e);
  }
}

const every = Object.values(ENTRIES);
const everyFile = Object.assign({}, ...every.map((e) => e.files)) as Files;
const everyImport = every.map((e) => e.js).join('\n');
const expected = every.map((e) => `${DASHED} ${e.at}`).sort();

for (const renderer of ['react', 'octane', 'plain'] as const) {
  test(`${renderer}: a rule is reported where it is written, however its stylesheet gets in`, async () => {
    const root = project(renderer, everyFile, everyImport);
    assert.deepEqual(await findings(root, renderer, 'ios'), expected);
    assert.match(failure.errors.map((e: any) => e.message).join('\n'), /takes the rule from src\/chip-b\.css:3\./);
  }, 60_000);

  test(`${renderer}: an @import with layer() is reported where it is written`, async () => {
    const root = project(renderer, LAYER.files, LAYER.js);
    assert.deepEqual(await findings(root, renderer, 'ios'), [`${DASHED} ${LAYER.at}`]);
  }, 60_000);
}

const IMPORT = ENTRIES['@import of a file'];

for (const target of NATIVE.slice(1))
  test(`${target}: an imported rule is reported`, async () => {
    const root = project('react', IMPORT.files, IMPORT.js!);
    assert.deepEqual(await findings(root, 'react', target), [`${DASHED} ${IMPORT.at}`]);
  }, 60_000);

// `display: table` is a rule of the web check too.
for (const renderer of ['react', 'octane'] as const)
  test(`web, ${renderer}: an imported rule is reported`, async () => {
    const root = project(
      renderer,
      { 'src/a.css': `@import './b.css';\n`, 'src/b.css': `\n.b { display: table; }\n` },
      `import './a.css';`,
    );
    assert.deepEqual(await findings(root, renderer, 'web'), ['css-display-table src/b.css:2']);
  }, 60_000);

test('two rules of an imported stylesheet are reported once each, only where they are written', async () => {
  const b = `${dashed('two')}.table { display: table; }\n`;
  const root = project('react', { 'src/a.css': `@import './b.css';\n`, 'src/b.css': b }, `import './a.css';`);
  assert.deepEqual(await findings(root, 'react', 'ios'), [`${DASHED} src/b.css:3`, 'css-display-table src/b.css:4']);
}, 60_000);

/** The bundler turns the first font's file into a `data:` URL. The author wrote the second one. */
const FONT = '@font-face { font-family: "F"; src: url("./f.ttf"); }\n';
const DATA_FONT = '@font-face { font-family: "D"; src: url("data:font/ttf;base64,AAEAAAAP"); }\n';
const FONT_FILES: Files = {
  'src/a.css': `@import './file.css';\n@import './data.css';\n`,
  'src/file.css': `\n${FONT}`,
  'src/data.css': `\n\n${DATA_FONT}`,
  'src/direct.css': DATA_FONT,
  'src/f.ttf': '\0\x01\0\0\0\x0f',
};
const FONT_FINDINGS = [
  'css-font-face-format src/data.css:3',
  'css-font-face-format src/direct.css:1',
  'css-font-face-import src/file.css:2',
];

for (const target of NATIVE)
  test(`${target}: a font has one error, and a data: URL is the author's only if they wrote it`, async () => {
    const root = project('react', FONT_FILES, `import './a.css';\nimport './direct.css';`);
    assert.deepEqual(await findings(root, 'react', target), FONT_FINDINGS);
  }, 60_000);

test('web: a font file the bundler puts into the stylesheet is no error', async () => {
  const files = { ...FONT_FILES, 'src/a.css': `@import './file.css';\n${FONT}` };
  const root = project('react', files, `import './a.css';`);
  assert.deepEqual(await findings(root, 'react', 'web'), []);
}, 60_000);

test('a stylesheet two files import is reported once', async () => {
  const root = project(
    'react',
    {
      'src/a.css': `@import './shared.css';\n`,
      'src/b.css': `@import './shared.css';\n`,
      'src/shared.css': dashed('shared'),
    },
    `import './a.css';\nimport './b.css';`,
  );
  assert.deepEqual(await findings(root, 'react', 'ios'), [`${DASHED} src/shared.css:3`]);
}, 60_000);

// The check reads the value a variable brings in, from whichever file sets it.
for (const [where, a, b, at] of [
  ['the importing file', ':root { --line: dashed; }', '.b { border-style: var(--line); }', 'src/b.css:2'],
  ['the imported file', '.a { border-style: var(--line); }', ':root { --line: dashed; }', 'src/a.css:2'],
])
  test(`a variable set in ${where} is checked where the other file uses it`, async () => {
    const root = project(
      'react',
      { 'src/a.css': `@import './b.css';\n${a}\n`, 'src/b.css': `\n${b}\n` },
      `import './a.css';`,
    );
    assert.deepEqual(await findings(root, 'react', 'ios'), [`${DASHED} ${at}`]);
  }, 60_000);

// A declaration the author wrote is checked before anything takes it out of the stylesheet.
const OVERRIDDEN = `.a {\n  border: 1px dashed red;\n  border: 1px solid red;\n}\n`;
for (const [what, vite] of [
  ['a minifier removes', { build: { cssMinify: true } }],
  ['no tool removes', {}],
  ['Lightning CSS removes', { css: { transformer: 'lightningcss' } }],
  [
    'a plugin that runs last removes',
    {
      plugins: [
        {
          name: 'drop',
          transform: { filter: { id: /a\.css$/ }, handler: () => ({ code: '.a { color: red; }', map: null }) },
        },
      ],
    },
  ],
] as const)
  test(`an overridden rule that ${what} is reported`, async () => {
    const root = project(
      'react',
      { 'src/a.css': `@import './b.css';\n`, 'src/b.css': OVERRIDDEN },
      `import './a.css';`,
    );
    assert.deepEqual(await findings(root, 'react', 'ios', vite), [`${DASHED} src/b.css:2`]);
  }, 60_000);

test('a rule in a CSS module nobody uses is reported', async () => {
  const root = project('react', { 'src/a.module.css': dashed('a') }, `import a from './a.module.css';`);
  assert.deepEqual(await findings(root, 'react', 'ios'), [`${DASHED} src/a.module.css:3`]);
}, 60_000);

test('a rule with no source is reported in the stylesheet the app imports, as generated', async () => {
  const root = project(
    'react',
    {
      'src/a.css': '.a { color: red; }\n',
      'postcss.config.mjs': `export default { plugins: [{
  postcssPlugin: 'adds',
  Once(root, { parse }) {
    const rule = parse('.added { border: 1px dashed red; }').first;
    rule.walk((node) => { node.source = undefined; });
    rule.source = undefined;
    if (root.source.input.file.endsWith('a.css')) root.append(rule);
  },
}] };\n`,
    },
    `import './a.css';`,
  );
  assert.deepEqual(await findings(root, 'react', 'ios'), [`${DASHED} src/a.css:5`]);
  assert.match(
    failure.errors[0].message,
    /The class `added` generates this CSS \(src\/a\.css, line 5 after bundling\)/,
  );
}, 60_000);

// `?inline` is text for JavaScript (the HTML of a <WebView>, say), not a stylesheet of the app.
test('?inline CSS is not checked and is not in the stylesheet', async () => {
  const root = project(
    'react',
    { 'src/inline.css': dashed('inline'), 'src/a.css': '.a { color: red; }\n' },
    `import './a.css';\nimport css from './inline.css?inline';\nglobalThis.css = css;`,
  );
  const opts = options(root, 'ios');
  const pre = await preflight(opts);
  const built = await buildNativeSources({ ...opts, ...pre.opts }, pre.gen, 'ios', pre.tools);
  assert.match(built.css, /\.a \{ color: red/);
  assert.doesNotMatch(built.css, /\.inline/);
  assert.match(built.js, /\.inline \{ border: 1px dashed red/);
}, 60_000);

// The ways such text could still become a stylesheet are refused.
for (const [renderer, entry, code] of [
  ['react', 'src/App.tsx', 'export const App = () => <style>{css}</style>;'],
  ['octane', 'src/App.tsrx', 'export function App() @{ <style>{css}</style> }'],
] as const)
  test(`${renderer}: a <style> with text that is not written in it is refused`, async () => {
    const root = project(
      renderer,
      { 'src/inline.css': dashed('inline'), [entry]: `import css from './inline.css?inline';\n${code}\n` },
      '',
    );
    await assert.rejects(build(root, renderer, 'ios'), (error: any) => {
      assert.equal(error.errors.length, 1);
      assert.match(error.errors[0].message, /<style> is not supported on native targets/);
      return true;
    });
  }, 60_000);

// Neither may the app hand it to the engine itself, whichever way it gets hold of BakeNative's function.
test('a stylesheet the app adds while it runs is refused, also through other files', async () => {
  const root = project(
    'octane',
    {
      'src/inline.css': dashed('inline'),
      'src/barrel.js': `export * from '@bake-native/core/host-runtime';\n`,
      'src/outer.js': `export * from './barrel.js';\n`,
      'src/session.js': `import { createSignalSession } from '@bake-native/core/host';\nexport const session = createSignalSession(globalThis.__bn);\n`,
      'src/editor.js': `export const editor = { addStylesheet() {} };\nexport function sendStyles() {}\n`,
      'src/import.js': `import { registerUniversalStyles } from '@bake-native/octane/renderer';\nregisterUniversalStyles('x', []);\n`,
      'src/dynamic.js': `export async function add() {\n  const { sendStyles } = await import('@bake-native/core/host-runtime');\n  sendStyles('x', []);\n}\n`,
      'src/named.js': `\n\nimport { sendStyles } from './outer.js';\nsendStyles('x', []);\n`,
      'src/namespace.js': `import * as all from './barrel.js';\n\n\nall['sendStyles']('x', []);\n`,
      'src/stored.js': `import { session } from './session.js';\nsession.addStylesheet('');\n`,
      'src/host.js': `globalThis.__bn.stylesheet('');\n`,
      'src/foreign.js': `import { View } from '@bake-native/octane';
import { editor, sendStyles } from './editor.js';
editor.addStylesheet(View);
sendStyles();\n`,
    },
    ['import', 'dynamic', 'named', 'namespace', 'stored', 'host', 'foreign']
      .map((n) => `import './${n}.js';`)
      .join('\n'),
  );
  assert.deepEqual(await findings(root, 'octane', 'ios'), [
    'css-runtime-stylesheet src/dynamic.js:2',
    'css-runtime-stylesheet src/host.js:1',
    'css-runtime-stylesheet src/import.js:1',
    'css-runtime-stylesheet src/named.js:3',
    'css-runtime-stylesheet src/namespace.js:4',
    'css-runtime-stylesheet src/stored.js:2',
  ]);
}, 60_000);

// The check turns the bundler's CSS source maps on. The rest of the app's `css` options stay.
test("the app's own css options still apply", async () => {
  const root = project(
    'react',
    { 'src/a.module.css': '.card { color: red; }\n', 'src/b.css': `@import './c.css';\n`, 'src/c.css': dashed('c') },
    `import a from './a.module.css';\nimport './b.css';\nglobalThis.a = a;`,
  );
  const seen: string[] = [];
  const vite = {
    css: {
      devSourcemap: false,
      modules: { generateScopedName: 'mine-[local]' },
      postcss: {
        plugins: [
          { postcssPlugin: 'sees', Once: (sheet: any) => void seen.push(basename(sheet.source.input.file ?? '')) },
        ],
      },
    },
    plugins: [
      {
        name: 'look',
        transform: {
          filter: { id: /module\.css$/ },
          handler: (code: string) => void seen.push(/mine-card/.exec(code)?.[0] ?? ''),
        },
      },
    ],
  };
  assert.deepEqual(await findings(root, 'react', 'ios', vite), [`${DASHED} src/c.css:3`]);
  assert.ok(seen.includes('b.css'), "the app's PostCSS plugin ran");
  assert.ok(seen.includes('mine-card'), "the app's class names are used");
}, 60_000);

test('the CSS reload of bake dev reports what the build reports, until the file is fixed', async () => {
  const root = project('react', { ...IMPORT.files, 'src/local-b.css': '.local { color: red; }\n' }, IMPORT.js!);
  const opts = { ...options(root, 'ios'), command: 'dev' };
  const pre = await preflight(opts);
  const round = { ...opts, ...pre.opts, hmr: {} };
  const full = await buildNativeSources(round, pre.gen, 'ios', pre.tools);
  const { capabilities, direct, images, loadedModules } = full.bundle;
  const state: NativeDevState = {
    target: 'ios',
    modules: new Map(full.dev!.modules.map((m) => [m.id, m.hash])),
    css: full.css,
    base: '',
    dir: join(root, '.bake/out/ios'),
    capabilities,
    incremental: createNativeHmrGraph({
      opts: round,
      target: 'ios',
      dev: full.dev!,
      stylesSources: full.stylesSources,
      markedCss: full.markedCss,
      capabilities,
      direct,
      nativeModuleNames: full.support.linked,
      viewTags: full.viewTags,
      hasIntl: false,
      hasWorkers: false,
      assetEntries: images.assets,
      loadedModules,
    }),
  };
  const save = (text: string) => {
    write(root, { 'src/local-b.css': text });
    return tryIncrementalNativeHmr({ ...round, changedFiles: ['src/local-b.css'] }, 'ios', pre.tools, state);
  };
  await assert.rejects(save(dashed('local')), (e: any) => {
    assert.deepEqual(located(e), [`${DASHED} ${IMPORT.at}`]);
    return true;
  });
  write(root, { 'src/f.ttf': FONT_FILES['src/f.ttf'] });
  await assert.rejects(save(FONT), (e: any) => {
    assert.deepEqual(located(e), ['css-font-face-import src/local-b.css:1']);
    return true;
  });
  const fixed = await save('.local { border: 1px solid red; }\n');
  assert.equal(fixed?.kind, 'css');
  assert.match((fixed as { css: string }).css, /1px solid red/);
}, 60_000);
