// pnpm exec vitest run packages/cli/test/web-dev-platform-files.test.ts
//
// `bake dev -t web` keeps what it found on the disk for one round. A platform file that comes or
// goes while it runs is the one the page gets after the next round.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const screen = (name: string) =>
  `import { Text } from '@bake-native/react';\nexport const Screen = () => <Text>${name}</Text>;\n`;

test('a new Screen.web.tsx replaces Screen.tsx on the page, and Screen.tsx is back when it goes', async (t) => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bake-dev-platform-')));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  const dependencies = { '@bake-native/react': '*', react: '*' };
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'app', private: true, type: 'module', dependencies }),
  );
  writeFileSync(
    join(root, 'src/App.tsx'),
    "import { Screen } from './Screen';\nexport const App = () => <Screen />;\n",
  );
  writeFileSync(join(root, 'src/Screen.tsx'), screen('plain'));

  const bake = join(repo, 'packages/cli/dist/bake.js');
  const child = spawn(process.execPath, [bake, 'dev', '--json', '--root', root, '-t', 'web', '--port', '0'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = new Promise<void>((done) => child.once('exit', () => done()));
  t.onTestFinished(async () => {
    child.kill();
    await exited;
  });
  let url = '';
  let log = '';
  let rest = '';
  const builds: any[] = [];
  const waiting: ((build: any) => void)[] = [];
  child.stderr.on('data', (chunk) => (log += chunk));
  child.stdout.on('data', (chunk) => {
    log += chunk;
    const lines = (rest + chunk).split('\n');
    rest = lines.pop()!;
    for (const line of lines) {
      if (!line.startsWith('{')) continue;
      const event = JSON.parse(line);
      if (event.event === 'serve') url = event.url;
      if (event.event !== 'build') continue;
      const next = waiting.shift();
      if (next) next(event);
      else builds.push(event);
    }
  });
  const nextBuild = () =>
    new Promise<any>((resolve, reject) => {
      if (builds.length) return resolve(builds.shift());
      const timer = setTimeout(() => reject(new Error(`no build in time\n${log}`)), 60_000);
      waiting.push((build) => {
        clearTimeout(timer);
        resolve(build);
      });
    });
  /** The file the page's `./Screen` is after a round that passed. */
  const shown = async () => {
    const build = await nextBuild();
    assert.equal(build.ok, true, JSON.stringify(build));
    const code = await (await fetch(new URL('/src/App.tsx', url))).text();
    return /["']\/src\/(Screen[^"'?]*)/.exec(code)?.[1];
  };

  assert.equal(await shown(), 'Screen.tsx');
  writeFileSync(join(root, 'src/Screen.web.tsx'), screen('web'));
  assert.equal(await shown(), 'Screen.web.tsx');
  rmSync(join(root, 'src/Screen.web.tsx'));
  assert.equal(await shown(), 'Screen.tsx');
}, 200_000);
