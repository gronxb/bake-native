import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, createServer, parseAst } from 'vite';
import { test } from 'vitest';
import { webIntl } from '@bake-native/compiler';

const locales = ['en', 'ko', 'zh-TW'];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'bake-intl-web-'));
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  writeFileSync(
    join(root, 'base.js'),
    `
    globalThis.values = [
      new Intl.PluralRules('ko').select(1),
      new Intl.PluralRules('zh-TW').select(1),
      new Intl.ListFormat('ko').format(['A','B'])
    ];
    globalThis.later = () => import('./later.js');
  `,
  );
  writeFileSync(join(root, 'later.js'), "export const late = new Intl.RelativeTimeFormat('ko').format(-1,'day');");
  return { root, configFile: false as const, logLevel: 'silent' as const, plugins: [webIntl(locales, parseAst)] };
}

test('web keeps guards and shadowed globals free of polyfill imports', () => {
  const plugin = webIntl(locales, parseAst);
  assert.equal(
    plugin.transform("typeof Intl.Segmenter; 'Locale' in Intl; function f(Intl){return Intl.Locale}", 'app.js'),
    undefined,
  );
  assert.match(plugin.transform("globalThis.Intl['NumberFormat']", 'app.js')!.code, /check\/NumberFormat/);
});

test('web resolves missing APIs before module evaluation and keeps lazy routes cold', async () => {
  const config = fixture();
  const { root } = config;
  try {
    const result = await build({
      ...config,
      base: './',
      build: {
        target: 'es2022',
        modulePreload: false,
        rollupOptions: { input: join(root, 'base.js'), output: { entryFileNames: 'app.js' } },
      },
    });
    const modules = [result]
      .flat()
      .flatMap((r) => r.output.flatMap((chunk) => (chunk.type === 'chunk' ? chunk.moduleIds : [])))
      .join('\n')
      .replaceAll('\\', '/');
    assert.match(modules, /intl-pluralrules\/locale-data\/zh\.js/);
    assert.match(modules, /intl-listformat\/locale-data\/ko\.js/);
    assert.doesNotMatch(modules, /locale-data\/de\.js|intl-durationformat|intl-segmenter/);

    const run = (script: string) =>
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
      import assert from 'node:assert/strict';
      import { registerHooks } from 'node:module';
      const loaded = [];
      registerHooks({ load(url, context, next) {
        loaded.push(url.split('/').at(-1));
        return next(url, context);
      } });
      ${script}
      assert.deepEqual(values, ['other','other','A 및 B']);
      assert.equal((await later()).late, '1일 전');
    `,
        ],
        { cwd: join(root, 'dist'), encoding: 'utf8' },
      );
    run(`
      await import('./app.js');
      assert.deepEqual(loaded.filter(name => !name.startsWith('preload-helper-')), ['app.js']);
    `);
    run(`
      globalThis.Intl = undefined;
      await import('./app.js');
      assert.equal(typeof Intl.RelativeTimeFormat, 'undefined');
      assert.equal(typeof Intl.NumberFormat, 'undefined');
    `);
    run(`
      const {getCanonicalLocales, NumberFormat, ListFormat} = Intl;
      delete Intl.Locale;
      delete Intl.PluralRules;
      await import('./app.js');
      assert.equal(Intl.getCanonicalLocales, getCanonicalLocales);
      assert.equal(Intl.NumberFormat, NumberFormat);
      assert.equal(Intl.ListFormat, ListFormat);
    `);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('web dev resolves the same virtual installers and their locale modules', async () => {
  const config = fixture();
  const server = await createServer({
    ...config,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const client = server.environments.client;
    const seen = new Set<string>();
    async function visit(url: string) {
      if (seen.has(url)) return;
      seen.add(url);
      assert.ok(await client.transformRequest(url), url);
      const mod = await client.moduleGraph.getModuleByUrl(url);
      for (const dep of mod!.importedModules) await visit(dep.url);
    }
    await visit('/base.js');
    assert.match([...seen].join('\n'), /intl-pluralrules\/locale-data\/ko\.js/);
  } finally {
    await server.close();
    rmSync(config.root, { recursive: true, force: true });
  }
});
