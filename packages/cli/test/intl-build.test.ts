// pnpm exec vitest run packages/cli/test/intl-build.test.ts
// `bake build` and `bake dev` judge the Intl uses the build cannot follow (#505): the rule itself is
// in intl-libraries.test.ts. The library is a real package in node_modules of the app.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, onTestFinished, test } from 'vitest';
import { preflight } from '../src/build.ts';
import { buildNativeSources } from '../src/build-sources.ts';
import { createNativeHmrGraph, tryIncrementalNativeHmr } from '../src/native-hmr-incremental.ts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));

const LIBRARY = {
  // The build cannot know which member `pick` reads, or what `range` is given.
  'src/node_modules/hidden-intl/package.json':
    '{ "name": "hidden-intl", "version": "1.0.0", "type": "module", "main": "index.js" }',
  'src/node_modules/hidden-intl/index.js': `export const pick = (name) => new (((all) => all[name])(Intl))('ko');
export const range = (formatter, a, b) => formatter.formatRange(a, b);
`,
};
const HEAD = `import { pick, range } from 'hidden-intl';`;
const LINE = 4; // of `code`, for both renderers

const RENDERERS = {
  react: {
    file: 'src/App.tsx',
    app: (code: string, head = '') => `import { Text } from '@bake-native/react';
${head}
export function App({ k = 'NumberFormat', a = null as any }: { k?: string; a?: any }) {
  ${code}
  return <Text>{String(v)}</Text>;
}
`,
  },
  octane: {
    file: 'src/App.tsrx',
    app: (code: string, head = '') => `// The app
${head}
export function App({ k = 'NumberFormat', a = null as any }: { k?: string; a?: any }) @{
  ${code}
  <text>{String(v)}</text>
}
`,
  },
};

async function open(renderer: keyof typeof RENDERERS, code: string, head: string, options: Record<string, any>) {
  const { file, app } = RENDERERS[renderer];
  const root = mkdtempSync(join(tmpdir(), 'bake-intl-build-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  for (const [name, text] of Object.entries(LIBRARY)) write(name, text);
  write(file, app(code, head));
  const base = {
    root,
    targets: ['android'],
    hermesc: null,
    hermescFlags: '-O0',
    aotCheck: true,
    bake: false,
    viewport: '393x852',
    json: true,
    locales: [],
    styles: [],
    ...options,
  };
  const pre = await preflight({ ...base, out: join(root, 'out/1') });
  assert.equal(pre.report.ok, true, JSON.stringify(pre.report));
  const opts = { ...base, ...pre.opts, out: join(root, 'out/1') };
  const full = await buildNativeSources(opts, pre.gen, 'android', pre.tools);
  return { file, app, write, opts, full, pre };
}

const errorsOf = (build: Promise<unknown>) =>
  build.then(
    () => assert.fail('the build passed'),
    (e: any) => {
      assert.ok(e.errors, e.stack);
      return e.errors.map((x: any) => [x.rule, x.loc.file, x.loc.line]);
    },
  );

describe.each(['react', 'octane'] as const)('%s', (renderer) => {
  const { file } = RENDERERS[renderer];
  const mode = { build: {}, dev: { command: 'dev', hmr: {} } };

  describe.each(['build', 'dev'] as const)('bake %s', (command) => {
    test('a library gives one warning for `Intl` and none for a range method', async () => {
      const { full } = await open(renderer, `const v = [pick(k), a && range(a, 1, 2)];`, HEAD, mode[command]);
      const warnings = [...new Set(full.sourceWarnings)];
      assert.equal(warnings.length, 1, warnings.join('\n'));
      assert.match(warnings[0], /^hidden-intl: .*node_modules\/hidden-intl\/index\.js:1/);
    });

    test('with `locales` the build knows which named APIs the size leaves out', async () => {
      const named = `const v = [new Intl.PluralRules(k), pick(k)];`;
      const locales = { ...mode[command], locales: ['ko'] };
      assert.deepEqual((await open(renderer, named, HEAD, locales)).full.intlHidden, { named: ['PluralRules'] });
      // Nothing is hidden, or nothing is added: there is no size to name.
      const known = await open(renderer, `const v = new Intl.PluralRules(k);`, '', locales);
      assert.equal(known.full.intlHidden, undefined);
      assert.equal((await open(renderer, `const v = pick(k);`, HEAD, mode[command])).full.intlHidden, undefined);
    });

    test('`intl.strict` makes it an error at the line in the library', async () => {
      const found = await errorsOf(
        open(renderer, `const v = pick(k);`, HEAD, { ...mode[command], intl: { strict: true } }),
      );
      assert.deepEqual(found, [['intl-unsupported', 'src/node_modules/hidden-intl/index.js', 1]]);
    });

    test('app code gets an error for `Intl` and a warning for a range method, each at its line', async () => {
      assert.deepEqual(await errorsOf(open(renderer, `const v = (Intl as any)[k];`, '', mode[command])), [
        ['intl-unsupported', file, LINE],
      ]);
      const { full } = await open(renderer, `const v = a && a.formatRange(1, 2);`, '', mode[command]);
      const warnings = [...new Set(full.sourceWarnings)];
      assert.equal(warnings.length, 1, warnings.join('\n'));
      assert(warnings[0].startsWith(`${file}:${LINE}:`), warnings[0]);
    });
  });

  test('a patch of bake dev follows the same rules', async () => {
    const start = `const v = new Intl.Locale(k);`;
    const { app, write, opts, full, pre } = await open(renderer, start, '', { ...mode.dev, locales: ['ko'] });
    const state = {
      target: 'android',
      modules: new Map(full.dev!.modules.map((m) => [m.id, m.hash])),
      css: full.css,
      base: 'base',
      dir: join(opts.root, 'out/1/android'),
      capabilities: full.bundle.capabilities,
      incremental: createNativeHmrGraph({
        opts,
        target: 'android',
        dev: full.dev!,
        stylesSources: full.stylesSources,
        capabilities: full.bundle.capabilities,
        direct: full.bundle.direct,
        nativeModuleNames: full.support.linked,
        viewTags: full.viewTags,
        intl: full.bundle.intl,
        hasWorkers: false,
        assetEntries: full.bundle.images.assets,
        loadedModules: full.bundle.loadedModules,
      }),
    };
    let round = 1;
    const patch = async (code: string) => {
      write(file, app(code));
      let reason = '';
      const result = await tryIncrementalNativeHmr(
        {
          ...opts,
          out: join(opts.root, `out/${++round}`),
          changedFiles: [file],
          onIncrementalFallback: (r: string) => (reason = r),
        },
        'android',
        pre.tools,
        state,
      );
      return result ? result.warnings : reason;
    };

    assert.deepEqual(await patch(`const v = new Intl.Locale(k + 1);`), []);
    const warnings = await patch(`const v = a && a.formatRange(1, 2);`);
    assert.equal(warnings.length, 1);
    assert(warnings[0].startsWith(`${file}:${LINE}:`), warnings[0]);
    // The running app has only Intl.Locale: the full build links the others.
    assert.equal(await patch(`const v = new Intl.PluralRules(k);`), 'new-intl-api');
    assert.equal(await patch(`const v = (Intl as any)[k];`), 'new-intl-api');
    assert.deepEqual(await errorsOf(patch(`const v = new Intl.NumberFormat('ko').formatRange(1, 2);`)), [
      ['intl-unsupported', file, LINE],
    ]);
  });
});
