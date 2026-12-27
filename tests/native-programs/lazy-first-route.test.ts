// A first route with a loader, on Hermes with the baked frame. The app is mounted in the call that evaluates the
// bundle, before the host goes on with the taps that waited. It starts bake_headless, which the CI job
// signal-engine-and-rust builds; without it the test fails.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { repo } from '../fail-closed/fixtures.ts';

const headless =
  process.env.BAKE_HEADLESS ??
  join(
    process.env.CARGO_TARGET_DIR ?? join(repo, 'native/rust/target'),
    'debug',
    process.platform === 'win32' ? 'bake_headless.exe' : 'bake_headless',
  );

const NAMED = `import('./Start').then((m) => ({ default: m.Start }))`;
const LOADERS = {
  // `import()` of a chunk answers in microtasks.
  chunk: `() => ${NAMED}`,
  // The same, but on the device after a timer. The build refuses a loader that also waits in the bake.
  timer: `() => globalThis.__bakeBaking ? ${NAMED} : new Promise((done) => setTimeout(() => done(${NAMED}), 100))`,
};

const SECOND = `, route('/broken', { bake: false, lazy: () => Promise.reject(new Error('offline')) })`;

function files(renderer: 'react' | 'octane', loader: string) {
  const react = renderer === 'react';
  const body = (jsx: string, before = '') => (react ? `{ ${before} return ${jsx}; }` : `@{ ${before} ${jsx} }`);
  const extension = react ? 'tsx' : 'tsrx';
  return {
    'package.json': JSON.stringify({ name: 'lazy-first-route', private: true, type: 'module' }),
    'bake.config.ts': "export default { targets: ['mac'], resumable: false };\n",
    [`src/App.${extension}`]: `import { createRouter, route, RouterProvider } from '@bake-native/${renderer}-router';
const router = createRouter([route('/', { lazy: ${loader} })${SECOND}]);
export ${react ? 'default ' : ''}function App() ${body('<RouterProvider router={router} />')}
`,
    [`src/Start.${extension}`]: `import { useState } from '${react ? 'react' : 'octane'}';
import { List, Pressable, Text, View } from '@bake-native/${renderer}';
import { useRouter } from '@bake-native/${renderer}-router';
const rows = Array.from({ length: 40 }, (_, i) => 'Row ' + i);
export function Start() ${body(
      `<View>
  <Pressable testID="count" onPress={() => setCount((n) => n + 1)}><Text>{'Count ' + count}</Text></Pressable>
  <Pressable testID="broken" onPress={() => { setCount((n) => n + 1); router.push('/broken'); }}><Text>Open</Text></Pressable>
  <List style={{ height: 288 }} data={rows} itemHeight={48} renderItem={({ item }) => <Text>{item}</Text>} />
</View>`,
      'const [count, setCount] = useState(0); const router = useRouter();',
    )}
`,
  };
}

/** The app on Hermes: its baked frame, and a tap that comes as soon as the bundle is evaluated. */
async function launch(renderer: 'react' | 'octane', loader: string, taps = ['count']) {
  const root = mkdtempSync(join(tmpdir(), 'bake-lazy-first-route-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  for (const [name, text] of Object.entries(files(renderer, loader))) writeFileSync(join(root, name), text);
  const cli = join(repo, 'packages/cli/dist/bake.js');
  const child = spawn(process.execPath, [cli, 'build', '--root', root, '--target', 'mac', '--json'], { cwd: repo });
  let out = '';
  child.stdout.on('data', (data) => (out += data));
  child.stderr.resume();
  await new Promise((done) => child.on('close', done));
  const { mac } = JSON.parse(out).targets;
  assert.ok(mac.ok, JSON.stringify(mac.diagnostics ?? mac));
  const run = (args: string[]) =>
    JSON.parse(
      execFileSync(headless, ['--bundle', mac.artifacts['app.hbc'], ...args], { encoding: 'utf8', timeout: 20_000 }),
    );
  return taps.map((id) => run(['--tap-testid', id, '--second-tap']));
}

for (const renderer of ['react', 'octane'] as const)
  test.concurrent(
    `${renderer}: a first route from a chunk is mounted before the first tap arrives`,
    { timeout: 120_000 },
    async ({ expect }) => {
      const [[chunk, broken], [timer]] = await Promise.all([
        launch(renderer, LOADERS.chunk, ['count', 'broken']),
        launch(renderer, LOADERS.timer),
      ]);
      for (const { bakedLoaded, frame0Texts } of [chunk, timer]) {
        expect(bakedLoaded).toBe(true);
        expect(frame0Texts).toEqual(expect.arrayContaining(['Count 0', 'Row 0', 'Row 5']));
      }
      // The rows of the list and the button are the baked views, and the tap is heard once.
      expect([chunk.viewsCreatedOnAdopt, chunk.viewsBeforeHermes > 6]).toEqual([0, true]);
      expect(chunk.postTapTexts).toEqual(expect.arrayContaining(['Count 1', 'Row 0', 'Row 5']));
      // The app that comes later does not hear it.
      expect(timer.postTapTexts).toContain('Count 0');
      // A route that does not load leaves the screen, and the release app goes on: the second tap is heard as well.
      expect(broken.postTapTexts).toEqual(expect.arrayContaining(['Count 1', 'Row 0']));
      expect([broken.tapHandled, broken.secondInteractionMs > 0]).toEqual([true, true]);
    },
  );
