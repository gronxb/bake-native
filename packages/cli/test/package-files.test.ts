import assert from 'node:assert/strict';
import { join } from 'node:path';
import { describe, test } from 'vitest';
import { preflight } from '../src/build.ts';
import { sha256 } from '../src/native-chunks.ts';
import { buildNativeSources } from '../src/build-sources.ts';
import { createNativeHmrGraph, tryIncrementalNativeHmr } from '../src/native-hmr-incremental.ts';
import { createTempProject } from './dev-bundle.ts';

const app = (label: string, name = 'from') => `import { Text } from '@bake-native/react';
import { ${name} } from 'pkg';
export function App() {
  return <Text>{'${label} ' + ${name}}</Text>;
}
`;

/** A React app with the one package `pkg` beside its sources. */
async function build(manifest: object, files: Record<string, string>, { name = 'from', hmr = {} } = {}) {
  const inPackage = {
    'package.json': JSON.stringify({ name: 'pkg', version: '1.2.3', type: 'module', ...manifest }),
    ...files,
  };
  const project = createTempProject({
    'src/App.tsx': app('v1', name),
    ...Object.fromEntries(Object.entries(inPackage).map(([file, text]) => [`src/node_modules/pkg/${file}`, text])),
  });
  const options = {
    command: 'dev',
    root: project.root,
    targets: ['ios'],
    hermesc: null,
    hermescFlags: '-O0',
    aotCheck: true,
    bake: false,
    viewport: '393x852',
    json: true,
    locales: [],
    styles: [],
  };
  const out = join(project.root, '.bake/dev/1');
  const ready = await preflight({ ...options, out });
  assert.equal(ready.report.ok, true, JSON.stringify(ready.report));
  const opts = { ...options, ...ready.opts, out, hmr };
  const run = () => buildNativeSources(opts, ready.gen, 'ios', ready.tools);
  return { project, opts, run, tools: ready.tools };
}

const BROWSER = { exports: { '.': { browser: './browser.js', default: './plain.js' } } };

/** What the build of an app refuses. */
async function refusal(manifest: object, files: Record<string, string>) {
  const { run } = await build(manifest, files);
  const error = await run().then(
    () => assert.fail('the build took it'),
    (thrown) => thrown,
  );
  assert.ok(error.errors, error.stack);
  return error.errors.map(({ message }: { message: string }) => message).join('\n');
}

describe('the file of a package on native targets', { timeout: 60_000 }, () => {
  test('a build says once which file it took instead of the one for browsers', async () => {
    const files = { 'plain.js': `export const from = 'PLAIN';\n`, 'browser.js': `export const from = 'BROWSER';\n` };
    const said =
      'pkg@1.2.3: native targets take plain.js, not its file for browsers (browser.js). To choose another file, set vite.resolve.alias in bake.config.ts.';
    const first = await (await build(BROWSER, files)).run();
    assert.match(first.js, /PLAIN/);
    assert.doesNotMatch(first.js, /BROWSER/);
    assert.deepEqual(
      first.sourceWarnings.filter((line) => line.startsWith('pkg@')),
      [said],
    );

    const prev = { target: 'ios', modules: new Map(), capabilities: first.bundle.capabilities };
    const update = await (await build(BROWSER, files, { hmr: { prev } })).run();
    assert.match(update.js, /PLAIN/);
    assert.equal(update.sourceWarnings.join('\n').includes('pkg@'), false);
  });

  test('a plain file that needs Node.js is refused, and the message names the file for browsers', async () => {
    const files = {
      'plain.js': `import { request } from 'node:http';\nexport const from = typeof request;\n`,
      'browser.js': `export const from = 'BROWSER';\n`,
    };
    const refused = await refusal(BROWSER, files);
    assert.match(refused, /importing Node\.js built-in `node:http`/);
    assert.match(refused, /global `fetch\(\)`/);
    assert.match(refused, /`browser\.js`, the file of `pkg` for browsers/);
    assert.match(refused, /`vite\.resolve\.alias`/);

    const alone = await refusal({ exports: './plain.js' }, files);
    assert.match(alone, /importing Node\.js built-in `node:http`/);
    assert.doesNotMatch(alone, /for browsers/);
  });

  // `jose` 5 does this in its file for Node.js.
  test('a name that a package passes on from Node.js is refused like an import', async () => {
    const files = {
      'plain.js': `import random from './random.js';\nexport const from = String(random(new Uint8Array(4)));\n`,
      'random.js': `export { randomFillSync as default } from 'node:crypto';\n`,
    };
    const refused = await refusal({ exports: './plain.js' }, files);
    assert.match(refused, /importing Node\.js built-in `node:crypto`/);
  });

  test('a hot update takes the file that the first build took', async () => {
    const manifest = { exports: { '.': { 'react-native': './native.js', default: './plain.js' } } };
    const files = { 'plain.js': `export const from = 'PLAIN';\n`, 'native.js': `export const from = 'NATIVE';\n` };
    const { project, opts, run, tools } = await build(manifest, files);
    const sources = await run();
    assert.ok(sources.dev);
    assert.match(sources.js, /NATIVE/);
    const { bundle, dev } = sources;
    const incremental = createNativeHmrGraph({
      opts,
      target: 'ios',
      dev,
      stylesSources: sources.stylesSources,
      capabilities: bundle.capabilities,
      direct: bundle.direct,
      nativeModuleNames: sources.support.linked,
      viewTags: sources.viewTags,
      hasIntl: false,
      hasWorkers: false,
      assetEntries: bundle.images.assets,
      loadedModules: bundle.loadedModules,
    });
    project.write('src/App.tsx', app('v2'));
    let reason = '';
    const patch = await tryIncrementalNativeHmr(
      {
        ...opts,
        out: join(project.root, '.bake/dev/2'),
        changedFiles: ['src/App.tsx'],
        onIncrementalFallback: (why: string) => (reason = why),
      },
      'ios',
      tools,
      {
        target: 'ios',
        modules: new Map(dev.modules.map((module) => [module.id, module.hash])),
        css: sources.css,
        base: sha256('base'),
        dir: opts.out,
        capabilities: bundle.capabilities,
        incremental,
      },
    );
    assert.ok(patch?.kind === 'patch', `the update needed a full build: ${reason}`);
    const code = patch.hbc.toString('utf8');
    assert.match(code, /v2/);
    assert.doesNotMatch(code, /PLAIN/);
    assert.deepEqual(patch.modules, ['src/App.tsx']);
  });
});
