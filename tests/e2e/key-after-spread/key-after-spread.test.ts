// pnpm exec vitest run tests/e2e/key-after-spread/key-after-spread.test.ts
//
// `<Row {...props} key={id} />`. For a key after a spread, JSX calls `createElement` of the import
// source, not its `jsx`. A press changes the key, so the row must start again
// with 0 taps; a row that is kept shows 1.
import assert from 'node:assert/strict';
import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright';
import { describe, onTestFinished, test } from 'vitest';
import { preflight } from '../../../packages/cli/src/build.ts';
import { buildNativeSources } from '../../../packages/cli/src/build-sources.ts';
import { createTempProject, mountVm } from '../../../packages/cli/test/dev-bundle.ts';
import { app, firstFrame } from '../../fail-closed/renderer-app.ts';

const bake = resolve(import.meta.dirname, '../../../packages/cli/dist/bake.js');

// The lowercase tags make `@bake-native/react` the import source of the file.
const screen = (renderer: string) => {
  const state = renderer === 'react' ? '{' : '@{';
  const back = renderer === 'react' ? 'return ' : '';
  return `import { useState } from '${renderer}';
function Row(props: { label: string; next: () => void }) ${state}
  const [taps, setTaps] = useState(0);
  const press = () => {
    setTaps(taps + 1);
    props.next();
  };
  ${back}<text onClick={press}>{props.label + ', taps ' + taps}</text>
}
export function App() ${state}
  const [key, setKey] = useState(1);
  const props = { label: 'row ' + key, next: () => setKey(key + 1) };
  ${back}<view><Row {...props} key={key} /></view>
}
`;
};

const RENDERERS = [
  ['react', 'src/App.tsx'],
  ['octane', 'src/App.tsrx'],
] as const;

describe.each(RENDERERS)('%s: a key after a spread', { timeout: 120_000 }, (renderer, file) => {
  test('works in the development server of the web', async () => {
    const { root } = createTempProject({ [file]: screen(renderer) });
    const args = [bake, 'dev', '--json', '--root', root, '-t', 'web', '--port', '0', '--no-devtools'];
    const server: ChildProcess = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'inherit'] });
    onTestFinished(async () => {
      server.kill();
      if (server.exitCode === null) await once(server, 'exit');
    });
    let url = '';
    for await (const line of createInterface({ input: server.stdout! })) {
      url = /http:\/\/[\w.]+:\d+\//.exec(line)?.[0] ?? '';
      if (url) break;
    }
    const browser = await chromium.launch();
    onTestFinished(() => browser.close());
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    await page.goto(url);
    const row = page.getByText('row 1, taps 0');
    await row.waitFor({ timeout: 20_000 }).catch(() => assert.fail(`the page is blank: ${errors.join('; ')}`));
    await row.click();
    await page.getByText('row 2, taps 0').waitFor({ timeout: 5_000 });
    assert.deepEqual(errors, []);
  });

  test('works in the native development bundle', async () => {
    const { root } = createTempProject({ [file]: screen(renderer) });
    const options = {
      command: 'dev',
      root,
      targets: ['ios'],
      hermesc: null,
      hermescFlags: '-O0',
      aotCheck: true,
      bake: false,
      viewport: '393x852',
      json: true,
      locales: [],
      styles: [],
      out: join(root, '.bake/dev/1'),
    };
    const ready = await preflight(options);
    const sources = await buildNativeSources({ ...options, ...ready.opts, hmr: {} }, ready.gen, 'ios', ready.tools);
    const vm = mountVm(sources.js, sources.css);
    const settled = () => new Promise((done) => setTimeout(done, 20));
    await settled();
    assert.equal(vm.text().trim(), 'row 1, taps 0');
    vm.press();
    await settled();
    assert.equal(vm.text().trim(), 'row 2, taps 0');
  });

  test('is on the baked first screen', (t) => {
    const { build, source } = app(t, renderer);
    source(screen(renderer));
    assert.ok(firstFrame(build('ios')).bytes.includes(Buffer.from('row 1, taps 0')));
  });
});
