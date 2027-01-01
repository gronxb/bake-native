// pnpm exec vitest run packages/cli/test/dev.test.ts
//
// `bake dev` on a temporary app: a saved change rebuilds, and the running app shows it.
//   web       a headless Chrome / Edge ($BAKE_TEST_BROWSER) opens the dev server; after a saved
//             change the page's report must carry the new text, from the same page load (a hot
//             update: `hmr`, and the same `page`) with the state its component had. Octane and
//             React. A new file loads the page again, and a save that fixes a render crash renders
//             the app again in the same page load. Skipped without a browser.
//   windows   the host exe ($BAKE_WINDOWS_HOST, else the staged examples/windows app) shows the new
//             bundle, whose top-level console.log must appear in its log: a host that connects to
//             bake dev's control server takes it in the running app (`hmr`, a level), an older one
//             is started again. Skipped off Windows, without a host exe or without hermesc.
//   mac       the host binary ($BAKE_MAC_HOST, else examples/mac's debug build) shows the new
//             bundle the same way (restarted, it reports `bake-dev shown` for its directory).
//             Skipped off macOS, without a host or without hermesc.
//   ios       only with BAKE_TEST_IOS_UDID=<a booted simulator> (the host app installed, or
//             BAKE_TEST_IOS_HOST=<App.app> to install): updated or relaunched on the new bundle.
//   android   only with BAKE_TEST_ANDROID_SERIAL=<device> (a debug build of examples/android
//             installed): updated in the running Activity, or pushed and restarted.
// All also check that a burst of saves makes one build, that a failing build (a syntax error on
// web, a fail-closed finding on the others) keeps the running app, and that the fix reloads it.
// Save → screen times go to the test's diagnostics. The device selection rules are unit-tested.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test, onTestFailed, onTestFinished } from 'vitest';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defaultHermesc } from '../dist/internal.js';
import { createWebRunner } from '../src/dev/web-runner.ts';
import { adbDevices, pickAndroid, pickSimulator } from '../src/devices.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../..');
const bake = join(here, '../dist/bake.js');
const hold = pathToFileURL(join(here, 'dev-hold.ts')).href;

/** App.tsrx whose bundle logs `bake-dev-marker <label>` when it loads and shows `Hello <label>`. */
const app = (label, extra = '') => `${extra}
console.log('bake-dev-marker ${label}');

export function App() @{
  <text>{'Hello ${label}'}</text>
}
`;

function tempApp(t, text, file = 'src/App.tsrx') {
  const root = mkdtempSync(join(tmpdir(), 'bake-dev-'));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, file), text);
  return root;
}

const save = (root, text) => writeFileSync(join(root, 'src/App.tsrx'), text);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs `bake dev --json`; `next(pred)` resolves with the first event from now on that matches.
 * `saves(write)` makes one burst of the files that `write` saves. `bake dev` joins changes less than 20 ms
 * apart, and one `writeFileSync` can take longer on a busy machine: it empties the file, then writes it.
 * So `bake dev` stands still while the files are written, and reads all their changes afterwards.
 */
function startDev(t, root, args) {
  const child = spawn(process.execPath, ['--import', hold, bake, 'dev', '--json', '--root', root, ...args], {
    cwd: repo,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  const events = [];
  const waiters = [];
  let rest = '';
  let stderr = '';
  child.stderr.on('data', (c) => (stderr += c));
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const e = JSON.parse(line);
      events.push(e);
      for (const w of [...waiters])
        if (w.pred(e)) {
          waiters.splice(waiters.indexOf(w), 1);
          w.resolve(e);
        }
    }
  });
  const exited = new Promise((r) => child.once('exit', r));
  // The test's own time limit says nothing about how far it got.
  onTestFailed(() =>
    console.error(`bake dev events:\n${events.map((e) => JSON.stringify(e)).join('\n')}\nstderr:\n${stderr}`),
  );
  // Killing bake dev on Windows skips its exit handler: stop the apps it started too.
  onTestFinished(async () => {
    if (child.connected) child.disconnect();
    child.kill('SIGINT');
    await Promise.race([exited, sleep(5000)]);
    child.kill();
    for (const e of events)
      if (e.event === 'launch')
        try {
          process.kill(e.pid);
        } catch {}
    await sleep(300);
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const next = (pred, what, ms = 90_000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(
              `timed out waiting for ${what}\nevents:\n${events.map((e) => JSON.stringify(e)).join('\n')}\nstderr:\n${stderr}`,
            ),
          ),
        ms,
      );
      waiters.push({
        pred,
        resolve: (e) => {
          clearTimeout(timer);
          resolve(e);
        },
      });
    });
  const gate = `${root}.hold`;
  const saves = async (write: () => void) => {
    writeFileSync(gate, '');
    try {
      child.send(gate);
      while (child.exitCode === null && child.signalCode === null && !existsSync(`${gate}.held`)) await sleep(2);
      write();
    } finally {
      rmSync(`${gate}.held`, { force: true });
      rmSync(gate, { force: true });
    }
  };
  return { events, next, saves };
}

test('dev exits when a second target fails after the web server starts', (t) => {
  const root = tempApp(t, app('startup'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const target = process.platform === 'darwin' ? 'windows' : 'mac';
  const result = spawnSync(
    process.execPath,
    [bake, 'dev', '--root', root, '--target', 'web,' + target, '--port', '0', '--once'],
    { encoding: 'utf8', timeout: 15000 },
  );
  assert.ifError(result.error);
  assert.match(result.stdout, /http:\/\/localhost:/);
  assert.match(result.stderr, new RegExp('bake dev --target ' + target));
  assert.ok(result.status > 0);
});

test('web: saves build with no page open, and the server gives the page of the last build', async (t) => {
  const root = tempApp(t, app('v1'));
  writeFileSync(join(root, 'vite.config.ts'), 'throw new Error("unexpected standalone Vite config")');
  writeFileSync(
    join(root, 'bake.config.ts'),
    `export default { vite: { plugins: [{
      name: 'test-dev', apply: 'serve',
      transformIndexHtml(html: string) { return html.replace('</head>', '<meta name="bake-plugin"></head>') },
    }] } };`,
  );
  const dev = startDev(t, root, ['-t', 'web', '--port', '0']);
  const { url } = await dev.next((e) => e.event === 'serve', 'the server');
  await dev.next((e) => e.event === 'build' && e.build === 1 && e.ok, 'the first build');
  // No page reports these rounds: each save is still built, one after the other.
  for (const build of [2, 3]) {
    const built = dev.next((e) => e.event === 'build' && e.build === build, 'build ' + build);
    await sleep(200);
    await dev.saves(() => save(root, app('v' + build)));
    assert.equal((await built).ok, true);
  }
  const page = await fetch(url);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<script[^>]+type="module"/);
  assert.match(html, /<meta name="bake-plugin">/);
});

test('web dev rejects invalid shared tags and CSS on save, then recovers', async (t) => {
  const source = (body: string) => `import './app.css'; export function App() @{ ${body} }`;
  const root = tempApp(t, source('<view />'));
  const css = (selector: string) => writeFileSync(join(root, 'src/app.css'), selector + ' { color: red }');
  css('.page');
  const dev = startDev(t, root, ['-t', 'web', '--port', '0']);
  const round = (n: number) => dev.next((e) => e.event === 'build' && e.build === n, 'build ' + n);
  assert.equal((await round(1)).ok, true);
  const changes: [() => void, string | null][] = [
    [() => save(root, source('<svg><text>Title</text></svg>')), 'place `Text` over the SVG'],
    [() => save(root, source('<view><svg /><text>Title</text></view>')), null],
    [() => css('view'), 'use a class selector'],
    [() => css('.view'), null],
  ];
  for (const [index, [edit, expected]] of changes.entries()) {
    await sleep(200);
    const next = round(index + 2);
    await dev.saves(edit);
    const result = await next;
    assert.equal(result.ok, !expected, JSON.stringify(result));
    if (expected) assert.ok(JSON.stringify(result.targets.web.diagnostics).includes(expected), JSON.stringify(result));
  }
});

/** Runs `bake dev` as in a terminal; `match(re)` waits until the output so far matches. */
function startTerminalDev(root, args) {
  const child = spawn(process.execPath, [bake, 'dev', '--root', root, ...args], {
    cwd: repo,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, NO_COLOR: '1' },
  });
  let out = '';
  child.stdout.setEncoding('utf8').on('data', (c) => (out += c));
  child.stderr.setEncoding('utf8').on('data', (c) => (out += c));
  const exited = new Promise((r) => child.once('exit', r));
  onTestFinished(async () => {
    child.kill('SIGINT');
    await Promise.race([exited, sleep(5000)]);
    child.kill();
    await sleep(300);
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const match = async (re: RegExp) => {
    for (const end = Date.now() + 20_000; Date.now() < end; await sleep(50)) {
      const m = out.match(re);
      if (m) return m;
    }
    throw new Error(`no ${re} in the terminal:\n${out}`);
  };
  return { match, text: () => out };
}

function browser() {
  return [
    process.env.BAKE_TEST_BROWSER,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ]
    .filter(Boolean)
    .find((p) => existsSync(p));
}

function windowsHost() {
  // As bake dev looks for it: explicit override, else the newest checkout build.
  if (process.env.BAKE_WINDOWS_HOST && existsSync(process.env.BAKE_WINDOWS_HOST)) return process.env.BAKE_WINDOWS_HOST;
  return [
    join(repo, 'examples/windows/dist/BakeNative/bakenative-app.exe'),
    join(repo, 'native/rust/target/release/bakenative-app.exe'),
  ]
    .filter((p) => existsSync(p))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

const shown = (target, build, text) => (e) =>
  e.event === 'shown' && e.target === target && e.build === build && (!text || e.text?.includes(text));

/** A headless browser on `url`, closed with the test. */
function openPage(url) {
  const profile = mkdtempSync(join(tmpdir(), 'bake-dev-browser-'));
  const page = spawn(
    browser(),
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--user-data-dir=${profile}`,
      url,
    ],
    { stdio: 'ignore' },
  );
  onTestFinished(async () => {
    page.kill();
    // On Windows the browser's other processes outlive the one that was started, and hold the
    // profile open: they are found by the profile they were started with. One that was starting
    // as the others were stopped is found by the next pass.
    for (let pass = 0; pass < 4; pass++) {
      if (process.platform === 'win32')
        spawnSync(
          'powershell',
          [
            '-NoProfile',
            '-Command',
            `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*${basename(profile)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
          ],
          { stdio: 'ignore', timeout: 60000 },
        );
      await sleep(400);
      try {
        // Not rmSync: on Windows it fails at the first file that is still held, whatever maxRetries says.
        await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        break;
      } catch {
        // Still held: stop what holds it and try again. A profile that stays is in the
        // temporary directory.
      }
    }
  }, 120_000);
}

/**
 * An app whose root shows `<label> mounts <n>`: n is the count of App instances this page load
 * made (state set when the component mounts). A hot update that keeps the component's state shows
 * the new label with the same n; a remount counts one more; a page that loads again starts at 1.
 */
const counted = {
  octane: {
    file: 'src/App.tsrx',
    app: (label, extra = '') => `import { useState } from 'octane';
${extra}
export function App() @{
  const [mounts] = useState(() => (window.__mounts = (window.__mounts ?? 0) + 1));
  <view>{'${label} mounts ' + mounts}</view>
}
`,
    broken: (text) => text.replace('</view>', '</span>'),
  },
  react: {
    file: 'src/App.tsx',
    app: (label, extra = '') => `import { useState } from 'react';
${extra}
export function App() {
  const [mounts] = useState(() => ((window as any).__mounts = ((window as any).__mounts ?? 0) + 1));
  return <view>${label} mounts {mounts}</view>;
}
`,
    broken: (text) => text.replace('</view>', '</span>'),
  },
};

test(
  'web loads the configured plural rules before a module reads a missing Intl API',
  { skip: !browser() && 'no Chrome / Edge (set BAKE_TEST_BROWSER)', timeout: 120_000 },
  async (t) => {
    const root = tempApp(
      t,
      `import './without-plurals.js';
import { result } from './plural.js';
export function App() @{
  <view>{result}</view>
}
`,
    );
    writeFileSync(join(root, 'bake.config.ts'), "export default {locales: ['ko', 'en']};");
    writeFileSync(join(root, 'src/without-plurals.js'), "Reflect.deleteProperty(Intl, 'PluralRules');");
    writeFileSync(
      join(root, 'src/plural.js'),
      "export const result = ['ko','en'].map(tag => new Intl.PluralRules(tag).select(1)).join(' ');",
    );
    const dev = startDev(t, root, ['-t', 'web', '--port', '0']);
    const { url } = await dev.next((e) => e.event === 'serve', 'the server');
    openPage(url);
    const first = await dev.next(shown('web', 1), 'the localized screen');
    assert.equal(first.text, 'other one');
  },
);

for (const renderer of ['octane', 'react'])
  test(
    `web (${renderer}): a saved change is a hot update that keeps the component's state, also when a file is new`,
    { skip: !browser() && 'no Chrome / Edge (set BAKE_TEST_BROWSER)', timeout: 180_000 },
    async (t) => {
      const { file, app, broken } = counted[renderer];
      const root = tempApp(t, app('v1'), file);
      const write = (text) => writeFileSync(join(root, file), text);
      const dev = startDev(t, root, ['-t', 'web', '--port', '0']);
      const { url } = await dev.next((e) => e.event === 'serve', 'the server');
      openPage(url);
      const first = await dev.next(shown('web', 1, 'v1 mounts 1'), 'the first screen');
      assert.equal(first.hmr, false, 'a page load');
      assert.ok(first.page, 'the page names its load');

      // A saved change: the same page load shows it, and the mounted component kept its state.
      const updated = dev.next(shown('web', 2), 'the hot update to v2');
      await dev.saves(() => write(app('v2')));
      const r2 = await updated;
      assert.equal(r2.text, 'v2 mounts 1', 'the new component with the state it had');
      assert.equal(r2.hmr, true);
      assert.equal(r2.page, first.page, 'the page did not load again');
      console.info(`web (${renderer}) save → screen ${Math.round(r2.ms)} ms`);

      // A syntax error: the round fails, the page keeps what it shows, and the fix is a hot
      // update on the state the component still has.
      const failed = dev.next((e) => e.event === 'build' && !e.ok, 'the failed build');
      await dev.saves(() => write(broken(app('v3'))));
      const f = await failed;
      assert.equal(f.build, 3);
      assert.ok(f.targets.web.diagnostics.length > 0, JSON.stringify(f));
      await sleep(300);
      assert.equal(
        dev.events.some((e) => e.event === 'shown' && e.build === 3),
        false,
        'the failed round reached no page',
      );
      const fixed = dev.next(shown('web', 4), 'the hot update after the fix');
      await dev.saves(() => write(app('v4')));
      const r4 = await fixed;
      assert.equal(r4.text, 'v4 mounts 1', 'the state survived the failed round');
      assert.equal(r4.hmr, true);
      assert.equal(r4.page, first.page);

      // A new file that the saved component imports: a hot update too.
      const updatedAgain = dev.next(shown('web', 5), 'the update with the new file');
      await dev.saves(() => {
        writeFileSync(join(root, 'src/more.ts'), `export const more = 'more';\n`);
        write(app('v5', `import { more } from './more';\nconsole.log(more);`));
      });
      const r5 = await updatedAgain;
      assert.equal(r5.text, 'v5 mounts 1', 'the new component with the state it had');
      assert.equal(r5.hmr, true);
      assert.equal(r5.page, first.page, 'the page did not load again');

      // A new file that nothing imports: the page stays, and so does the state in the next save.
      const built = dev.next((e) => e.event === 'build' && e.build === 6, 'the round of the unused file');
      await dev.saves(() => writeFileSync(join(root, 'src/unused.ts'), `export const unused = 1;\n`));
      assert.equal((await built).ok, true);
      const last = dev.next(shown('web', 7), 'the hot update after the unused file');
      await dev.saves(() => write(app('v7')));
      const r7 = await last;
      assert.equal(r7.text, 'v7 mounts 1', 'the state survived the unused file');
      assert.equal(r7.page, first.page, 'the page did not load again');
      const loads = dev.events.filter((e) => e.event === 'shown' && !e.hmr);
      assert.equal(loads.length, 1, 'the page loaded once');
      assert.equal(dev.events.filter((e) => e.event === 'build').length, 7, 'one build per save');
    },
  );

/**
 * An app that throws while it renders: `mounted` once an effect ran (the app mounted, then a render
 * error nothing catches unmounts it and leaves the page blank), `always` on every render, or never.
 */
const crashing = {
  octane: {
    file: 'src/App.tsrx',
    app: (label, crash) => `import { useEffect, useState } from 'octane';

export function App() @{
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (${crash === 'always'} || (${crash === 'mounted'} && mounted)) throw new Error('render crash ${label}');
  <view>{'${label} rendered'}</view>
}
`,
  },
  react: {
    file: 'src/App.tsx',
    app: (label, crash) => `import { useLayoutEffect, useState } from 'react';

export function App() {
  const [mounted, setMounted] = useState(false);
  // Before the first paint, so the page never reports the mounted app.
  useLayoutEffect(() => setMounted(true), []);
  if (${crash === 'always'} || (${crash === 'mounted'} && mounted)) throw new Error('render crash ${label}');
  return <view>${label} rendered</view>;
}
`,
  },
};

for (const renderer of ['octane', 'react'])
  test(
    `web (${renderer}): a save that fixes a render crash renders the app again`,
    { skip: !browser() && 'no Chrome / Edge (set BAKE_TEST_BROWSER)', timeout: 180_000 },
    async (t) => {
      const { file, app } = crashing[renderer];
      const root = tempApp(t, app('v1', 'mounted'), file);
      const write = (text) => writeFileSync(join(root, file), text);
      const dev = startDev(t, root, ['-t', 'web', '--port', '0']);
      const { url } = await dev.next((e) => e.event === 'serve', 'the server');
      openPage(url);
      const first = await dev.next(shown('web', 1), 'the first page load');
      assert.equal(first.text, '', 'the render crash unmounted the app');

      // A save that still crashes: the new code runs into a render error again.
      const still = dev.next(shown('web', 2), 'the save that still crashes');
      await dev.saves(() => write(app('v2', 'always')));
      assert.equal((await still).text, '', 'the new code ran into the same crash');

      // A save that fixes it: the same page load renders the app again.
      const fixed = dev.next(shown('web', 3), 'the save that fixes the crash');
      await dev.saves(() => write(app('v3', 'never')));
      const r3 = await fixed;
      assert.equal(r3.text, 'v3 rendered', 'the fixed app is on the page');
      assert.equal(r3.page, first.page, 'the page did not load again');
    },
  );

/** The `error` event of a page error. */
const pageError = (e, text) => e.event === 'error' && e.target === 'web' && e.title.includes(text);

/** An app that throws on line 3: while it renders for the first time, or `after` ms later. */
const throwing = {
  octane: (after) => ({
    file: 'src/App.tsrx',
    text: `import { useEffect } from 'octane';
const fail = () => {
  throw new Error('page broke');
};
export function App() @{
  ${after ? `useEffect(() => void setTimeout(fail, ${after}), []);` : 'fail();'}
  <text>{'Hello'}</text>
}
`,
  }),
  react: (after) => ({
    file: 'src/App.tsx',
    text: `import { useEffect } from 'react';
const fail = () => {
  throw new Error('page broke');
};
export function App() {
  ${after ? `useEffect(() => void setTimeout(fail, ${after}), []);` : 'fail();'}
  return <text>Hello</text>;
}
`,
  }),
};

for (const renderer of ['react', 'octane'] as const)
  for (const [when, after] of [
    ['before the first screen', 0],
    ['after the first screen', 1500],
  ] as const)
    test(
      `web (${renderer}): an error of the page ${when} is in the terminal and in --json once`,
      { skip: !browser() && 'no Chrome / Edge (set BAKE_TEST_BROWSER)' },
      async (t) => {
        const { file, text } = throwing[renderer](after);
        const json = startDev(t, tempApp(t, text, file), ['-t', 'web', '--port', '0']);
        const { url } = await json.next((e) => e.event === 'serve', 'the server');
        const first = json.next(shown('web', 1), 'the first screen');
        const failed = json.next((e) => pageError(e, 'page broke'), 'the error event', 20_000);
        openPage(url);
        const error = await failed;
        await first;
        assert.equal(error.kind, 'runtime');
        assert.equal(error.payload.codeFrame.file, file);
        assert.equal(error.payload.codeFrame.line, 3);
        assert.ok(error.formatted.includes(`at ${file}:3:`), error.formatted);

        const words = startTerminalDev(tempApp(t, text, file), ['-t', 'web', '--port', '0', '--no-devtools']);
        openPage((await words.match(/http:\/\/localhost:\d+\//))[0]);
        await words.match(/start → screen/);
        await words.match(new RegExp(`at ${file}:3:`));

        // Time for a second report of the same error.
        await sleep(1000);
        assert.equal(json.events.filter((e) => e.event === 'error').length, 1);
        assert.equal(words.text().split('✗ web  Error: page broke').length - 1, 1, words.text());
      },
    );

test('web: an error of the page goes to the terminal, DevTools and onError once; a failed update only to the last two', async () => {
  const root = tempApp(null, app('v1'));
  const got: [string, any][] = [];
  const devtools = {
    registerTarget() {},
    unregisterTarget() {},
    emitException: (target, payload) => got.push(['devtools ' + target, payload]),
  };
  const runner = await createWebRunner(
    { root, port: 0 } as any,
    (e) => e.event === 'error' && got.push(['terminal', e.payload]),
    devtools as any,
    (payload) => got.push(['onError', payload]),
  );
  onTestFinished(async () => {
    await runner.close();
    rmSync(root, { recursive: true, force: true });
  });
  const send = (kind) =>
    fetch(`${runner.url}__bake/symbolicate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind, name: 'Error', message: `${kind} message`, stack: '' }),
    }).then((r) => r.json());
  for (const kind of ['runtime', 'unhandledRejection']) {
    const payload = await send(kind);
    assert.deepEqual(JSON.parse(JSON.stringify(got.splice(0))), [
      ['terminal', payload],
      ['devtools web', payload],
      ['onError', payload],
    ]);
  }
  // The build already printed it.
  const payload = await send('hmr');
  assert.deepEqual(JSON.parse(JSON.stringify(got.splice(0))), [
    ['devtools web', payload],
    ['onError', payload],
  ]);
});

test(
  'web: a page that connects after a save gets that change',
  { skip: !browser() && 'no Chrome / Edge (set BAKE_TEST_BROWSER)' },
  async (t) => {
    const root = tempApp(t, app('v1'));
    // The page's connection for updates stays closed until the file `connect` is there.
    writeFileSync(
      join(root, 'bake.config.ts'),
      `import { existsSync } from 'node:fs';
import { Server } from 'node:http';
const emit = Server.prototype.emit;
Server.prototype.emit = function (event: any, ...args: any[]) {
  if (event !== 'upgrade' || args[0].headers['sec-websocket-protocol'] !== 'vite-hmr') return emit.call(this, event, ...args);
  const open = () => (existsSync(${JSON.stringify(join(root, '.bake/connect'))}) ? emit.call(this, event, ...args) : setTimeout(open, 20));
  open();
  return true;
};
export default {};
`,
    );
    const dev = startDev(t, root, ['-t', 'web', '--port', '0']);
    const { url } = await dev.next((e) => e.event === 'serve', 'the server');
    openPage(url);
    const first = await dev.next(shown('web', 1, 'Hello v1'), 'the first screen');

    const built = dev.next((e) => e.event === 'build' && e.build === 2 && e.ok, 'the build of the save');
    await dev.saves(() => save(root, app('v2')));
    await built;
    await sleep(300);
    assert.equal(dev.events.filter((e) => e.event === 'shown').length, 1, 'the page is not connected yet');
    const updated = dev.next(shown('web', 2, 'Hello v2'), 'the change on the page');
    writeFileSync(join(root, '.bake/connect'), '');
    assert.notEqual((await updated).page, first.page, 'the page loaded again');
  },
);

test(
  'web: a saved change updates the page; a failed build keeps it',
  { skip: !browser() && 'no Chrome / Edge (set BAKE_TEST_BROWSER)' },
  async (t) => {
    const root = tempApp(t, app('v1'));
    const dev = startDev(t, root, ['-t', 'web', '--port', '0']);
    const { url } = await dev.next((e) => e.event === 'serve', 'the server');
    openPage(url);
    await dev.next(shown('web', 1, 'Hello v1'), 'the first screen');

    // Three saves together: one build, and the page shows it.
    const reloaded = dev.next(shown('web', 2, 'Hello v2'), 'the update to v2');
    await dev.saves(() => {
      save(root, app('draft-a'));
      save(root, app('draft-b'));
      save(root, app('v2'));
    });
    const r2 = await reloaded;
    console.info(`web save → screen ${Math.round(r2.ms)} ms`);

    // A syntax error: the build fails and the page keeps build 2.
    const failed = dev.next((e) => e.event === 'build' && !e.ok, 'the failed build');
    await dev.saves(() => save(root, app('v3').replace('</text>', '</span>')));
    const f = await failed;
    assert.equal(f.build, 3);
    assert.ok(f.targets.web.diagnostics.length > 0, JSON.stringify(f));

    const fixed = dev.next(shown('web', 4, 'Hello v4'), 'the update after the fix');
    // An atomic replacement can preserve an old mtime. It must still count as a new save.
    const replacement = join(root, 'src/App.tsrx.tmp');
    writeFileSync(replacement, app('v4'));
    utimesSync(replacement, 1, 1);
    // The Windows file watcher can briefly hold the source open after the failed build.
    // Keep the save atomic and wait only for a sharing violation to clear.
    const deadline = Date.now() + 1000;
    for (;;) {
      try {
        renameSync(replacement, join(root, 'src/App.tsrx'));
        break;
      } catch (error: any) {
        if (process.platform !== 'win32' || !['EPERM', 'EBUSY'].includes(error.code) || Date.now() >= deadline)
          throw error;
        await sleep(25);
      }
    }
    const r4 = await fixed;
    console.info(`web save → screen after a fix ${Math.round(r4.ms)} ms`);
    assert.equal(dev.events.filter((e) => e.event === 'build').length, 4, 'one build per burst of saves');
  },
);

test(
  'windows: a saved change reaches the app (a hot update, or a restart of an older host); a fail-closed finding keeps it',
  {
    skip:
      process.platform !== 'win32'
        ? 'Windows only'
        : !windowsHost()
          ? 'no host exe (set BAKE_WINDOWS_HOST or run `pnpm windows -- --no-run`)'
          : !defaultHermesc() && 'no hermesc',
  },
  async (t) => {
    const root = tempApp(t, app('w1'));
    const dev = startDev(t, root, ['-t', 'windows', '--host', windowsHost()]);
    const marker = (label) =>
      dev.next(
        (e) => e.event === 'log' && e.target === 'windows' && e.line.includes(`bake-dev-marker ${label}`),
        `the ${label} bundle's log`,
      );
    const first = await Promise.all([dev.next(shown('windows', 1), 'the first screen'), marker('w1')]).then(([s]) => s);

    const loaded = marker('w2');
    const reloaded = dev.next(shown('windows', 2), 'w2 on screen');
    await dev.saves(() => {
      save(root, app('draft-a'));
      save(root, app('w2'));
    });
    const r2 = await reloaded;
    await loaded;
    const launches = () => dev.events.filter((e) => e.event === 'launch');
    if (r2.hmr) {
      // A host connected to bake dev: the running app took the update.
      assert.ok(r2.level >= 1 && r2.level <= 3, JSON.stringify(r2));
      assert.equal(launches().length, 1, 'the app was not started again');
      console.info(
        `windows save → screen ${Math.round(r2.ms)} ms (build ${Math.round(r2.buildMs)} ms, hot update level ${r2.level})`,
      );
    } else {
      assert.notEqual(r2.pid, first.pid);
      assert.match(r2.hbc, /[\\/]2[\\/]windows[\\/]app\.hbc$/);
      console.info(
        `windows save → screen ${Math.round(r2.ms)} ms (build ${Math.round(r2.buildMs)} ms, launch ${Math.round(r2.launchMs)} ms)`,
      );
    }
    const running = launches().at(-1).pid;

    // An unsupported global fails closed: the build reports it and the app keeps running.
    const failed = dev.next((e) => e.event === 'build' && !e.ok, 'the failed build');
    await dev.saves(() => save(root, app('w3', `const title = document.title;\nconsole.log(title);`)));
    const f = await failed;
    assert.equal(f.targets.windows.errors[0].id, 'global-document', JSON.stringify(f.targets.windows));
    await sleep(300);
    assert.doesNotThrow(() => process.kill(running, 0), 'the app from build 2 is still running');
    assert.equal(
      dev.events.some((e) => e.event === 'exit'),
      false,
    );

    const fixedLoad = marker('w4');
    const fixed = dev.next(shown('windows', 4), 'w4 on screen');
    await dev.saves(() => save(root, app('w4')));
    const r4 = await fixed;
    await fixedLoad;
    assert.equal(Boolean(r4.hmr), Boolean(r2.hmr));
    if (!r4.hmr) assert.notEqual(r4.pid, r2.pid);
    console.info(`windows save → screen after a fix ${Math.round(r4.ms)} ms`);
    assert.equal(dev.events.filter((e) => e.event === 'build').length, 4, 'one build per burst of saves');
  },
);

function macHost() {
  return [process.env.BAKE_MAC_HOST, join(repo, 'examples/mac/.build/debug/MacApp')]
    .filter(Boolean)
    .find((p) => existsSync(p));
}

/** mac, ios, android: save → the app shows the new build (a hot update, or a restart of a host
 *  that does not connect to bake dev); a fail-closed finding keeps it. */
async function nativeRound(t, target, args) {
  const root = tempApp(t, app('n1'));
  const dev = startDev(t, root, ['-t', target, ...args]);
  // mac and ios forward the bundle's console (BakeNativeDev); android's goes to logcat only.
  const marker = (label) =>
    target === 'android'
      ? Promise.resolve()
      : dev.next(
          (e) => e.event === 'log' && e.target === target && e.line.includes(`bake-dev-marker ${label}`),
          `the ${label} bundle's log`,
        );
  const lastBuild = () => Math.max(0, ...dev.events.filter((e) => e.event === 'build').map((e) => e.build));
  // The first screen of a build after `after` (a loaded machine may split a burst of saves).
  const shownAfter = (after, what) =>
    dev.next((e) => e.event === 'shown' && e.target === target && e.build > after, what, 120_000);
  const first = await Promise.all([shownAfter(0, 'the first screen'), marker('n1')]).then(([s]) => s);
  assert.ok(first.appMs >= 0, JSON.stringify(first));

  const loaded = marker('n2');
  const reloaded = shownAfter(first.build, 'the restart onto n2');
  await dev.saves(() => {
    save(root, app('draft-a'));
    save(root, app('n2'));
  });
  const r2 = await reloaded;
  await loaded;
  if (r2.hmr) {
    assert.ok(r2.level >= 1 && r2.level <= 3, JSON.stringify(r2));
    console.info(
      `${target} save → screen ${Math.round(r2.ms)} ms (build ${Math.round(r2.buildMs)} ms, hot update level ${r2.level})`,
    );
  } else {
    if (target === 'mac') assert.notEqual(r2.pid, first.pid);
    console.info(
      `${target} save → screen ${Math.round(r2.ms)} ms (build ${Math.round(r2.buildMs)} ms, restart → screen ${Math.round(r2.launchMs)} ms, process start → first JS commit ${r2.appMs} ms)`,
    );
  }
  const running = dev.events.filter((e) => e.event === 'launch').at(-1)?.pid;
  await sleep(300);
  const good = lastBuild();

  // An unsupported global fails closed: the build reports it and the app keeps running.
  const failed = dev.next((e) => e.event === 'build' && !e.ok, 'the failed build');
  await dev.saves(() => save(root, app('n3', `const title = document.title;\nconsole.log(title);`)));
  const f = await failed;
  assert.equal(f.targets[target].errors[0].id, 'global-document', JSON.stringify(f.targets[target]));
  await sleep(500);
  assert.equal(
    dev.events.some((e) => (e.event === 'launch' || e.event === 'shown') && e.build > good),
    false,
    'the failed build never launched',
  );
  if (target === 'mac') {
    assert.doesNotThrow(() => process.kill(running, 0), 'the app from the last good build is still running');
    assert.equal(
      dev.events.some((e) => e.event === 'exit'),
      false,
    );
  }

  const fixedLoad = marker('n4');
  const fixed = shownAfter(f.build, 'the restart after the fix');
  await dev.saves(() => save(root, app('n4')));
  const r4 = await fixed;
  await fixedLoad;
  console.info(`${target} save → screen after a fix ${Math.round(r4.ms)} ms`);
}

test(
  'mac: a saved change reaches the app (a hot update, or a restart); a fail-closed finding keeps it',
  {
    skip:
      process.platform !== 'darwin'
        ? 'macOS only'
        : !macHost()
          ? 'no Mac host (set BAKE_MAC_HOST or `swift build --package-path examples/mac --product MacApp`)'
          : !defaultHermesc() && 'no hermesc',
  },
  (t) => nativeRound(t, 'mac', ['--host', macHost()]),
);

test(
  'ios: a saved change reaches the simulator app (a hot update, or a relaunch)',
  {
    skip: !process.env.BAKE_TEST_IOS_UDID
      ? 'set BAKE_TEST_IOS_UDID=<booted simulator> to run'
      : !defaultHermesc() && 'no hermesc',
  },
  (t) =>
    nativeRound(t, 'ios', [
      '--udid',
      process.env.BAKE_TEST_IOS_UDID,
      ...(process.env.BAKE_TEST_IOS_HOST ? ['--ios-host', process.env.BAKE_TEST_IOS_HOST] : []),
    ]),
);

test(
  'android: a saved change reaches the Activity (a hot update, or a restart on the pushed bundle)',
  {
    skip: !process.env.BAKE_TEST_ANDROID_SERIAL
      ? 'set BAKE_TEST_ANDROID_SERIAL=<device> to run'
      : !defaultHermesc() && 'no hermesc',
  },
  (t) => nativeRound(t, 'android', ['--serial', process.env.BAKE_TEST_ANDROID_SERIAL]),
);

test('device selection: an explicit id, else the only one; never a guess', () => {
  const devices = {
    'com.apple.CoreSimulator.SimRuntime.iOS-26-4': [
      { udid: 'A', name: 'iPhone A', state: 'Booted' },
      { udid: 'B', name: 'iPhone B', state: 'Shutdown' },
    ],
    'com.apple.CoreSimulator.SimRuntime.iOS-27-2': [{ udid: 'C', name: 'iPhone C', state: 'Booted' }],
  };
  assert.equal(pickSimulator(devices, 'C').udid, 'C');
  assert.throws(
    () => pickSimulator(devices),
    /several simulators are booted; pass --udid:\n  A  iPhone A \(iOS-26-4\)\n  C/,
  );
  assert.throws(() => pickSimulator(devices, 'B'), /B is not booted \(bake dev never boots one\)/);
  assert.equal(pickSimulator({ x: [devices['com.apple.CoreSimulator.SimRuntime.iOS-26-4'][0]] }).udid, 'A');
  assert.throws(() => pickSimulator({}), /no booted iOS simulator/);

  const adb = adbDevices('List of devices attached\nemulator-5588\tdevice\nemulator-5590\toffline\nR5CT\tdevice\n\n');
  assert.deepEqual(adb, [
    { serial: 'emulator-5588', state: 'device' },
    { serial: 'emulator-5590', state: 'offline' },
    { serial: 'R5CT', state: 'device' },
  ]);
  assert.equal(pickAndroid(adb, 'R5CT'), 'R5CT');
  assert.throws(() => pickAndroid(adb), /several Android devices are attached; pass --serial/);
  assert.throws(() => pickAndroid(adb, 'emulator-5590'), /emulator-5590 is offline/);
  assert.throws(() => pickAndroid(adb, 'nope'), /adb does not list nope/);
  assert.equal(pickAndroid(adb.slice(0, 2)), 'emulator-5588');
  assert.throws(() => pickAndroid([]), /no Android device/);
});
