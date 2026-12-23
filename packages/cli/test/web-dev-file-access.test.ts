// pnpm exec vitest run packages/cli/test/web-dev-file-access.test.ts
//
// What the dev server of `bake dev -t web` may read. An app shows its page wherever its packages
// lie (linked from another folder, or in a node_modules above the app), and a file that is
// neither the app's nor one of those packages' is refused.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test, type TestContext } from 'vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const bake = join(repo, 'packages/cli/dist/bake.js');
const SECRET = 'not for the browser';

const OCTANE_IMPORT =
  "import { Text } from '@bake-native/octane';\nexport function App() @{\n  <Text>{'hi'}</Text>\n}\n";
const OCTANE_PLAIN = "export function App() @{\n  <text>{'hi'}</text>\n}\n";
const REACT_IMPORT = "import { Text } from '@bake-native/react';\nexport const App = () => <Text>hi</Text>;\n";

function write(root: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

/** A new folder whose node_modules is this repository's: every package's real folder is outside it. */
function workspace(t: TestContext, files: Record<string, string>) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bake-dev-access-')));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  write(root, { 'secret.txt': SECRET, ...files });
  return root;
}

const manifest = (name: string, renderer: string) =>
  JSON.stringify({
    name,
    private: true,
    type: 'module',
    dependencies: { [`@bake-native/${renderer}`]: '*', [renderer]: '*' },
  });

/** Starts `bake dev -t web` in `root` and waits for its first build. */
async function dev(t: TestContext, root: string): Promise<{ url: string; build: any }> {
  const child = spawn(process.execPath, [bake, 'dev', '--json', '--root', root, '-t', 'web', '--port', '0'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = new Promise<void>((done) => child.once('exit', () => done()));
  t.onTestFinished(async () => {
    child.kill();
    await exited;
  });
  let rest = '';
  let log = '';
  let url = '';
  child.stderr.on('data', (chunk) => (log += chunk));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no build in time\n${log}`)), 90_000);
    void exited.then(() => reject(new Error(`bake dev ended\n${log}`)));
    child.stdout.on('data', (chunk) => {
      log += chunk;
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const line of lines) {
        if (!line.startsWith('{')) continue;
        const event = JSON.parse(line);
        if (event.event === 'serve') url = event.url;
        if (event.event !== 'build') continue;
        clearTimeout(timer);
        resolve({ url, build: event });
      }
    });
  });
}

async function shows(t: TestContext, root: string) {
  const { url, build } = await dev(t, root);
  assert.equal(build.ok, true, JSON.stringify(build.targets?.web?.diagnostics ?? build));
  const page = await (await fetch(url)).text();
  assert.match(page, /<div id="root">/);
  return url;
}

/** The request as written: `fetch` would resolve `..` before it sends. */
const request = (url: string, path: string) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    get({ host: '127.0.0.1', port: new URL(url).port, path }, (res) => {
      let body = '';
      res.setEncoding('utf8').on('data', (chunk) => (body += chunk));
      res.on('end', () => resolve({ status: res.statusCode!, body }));
    }).on('error', reject);
  });

const fsPath = (path: string) => `/@fs/${path.replaceAll('\\', '/').replace(/^\//, '')}`;

describe.concurrent('bake dev -t web shows the page of', () => {
  test('an Octane app with linked packages that imports a component', async (t) => {
    await shows(t, workspace(t, { 'package.json': manifest('app', 'octane'), 'src/App.tsrx': OCTANE_IMPORT }));
  }, 120_000);

  test.for([
    ['an Octane app that imports a component', 'octane', 'App.tsrx', OCTANE_IMPORT],
    ['an Octane app without an import', 'octane', 'App.tsrx', OCTANE_PLAIN],
    ['a React app that imports a component', 'react', 'App.tsx', REACT_IMPORT],
  ])(
    '%s, with node_modules above the app',
    async ([, renderer, file, source], t) => {
      const root = workspace(t, {
        'packages/a/package.json': manifest('a', renderer),
        [`packages/a/src/${file}`]: source,
      });
      await shows(t, join(root, 'packages/a'));
    },
    120_000,
  );

  test('an Octane app that imports a component of another package of its workspace', async (t) => {
    const root = workspace(t, {
      'packages/a/package.json': manifest('a', 'octane'),
      'packages/a/src/App.tsrx':
        "import { Badge } from '../../ui/src/Badge.tsrx';\nexport function App() @{\n  <Badge />\n}\n",
      'packages/ui/package.json': manifest('ui', 'octane'),
      'packages/ui/src/Badge.tsrx':
        "import { Text } from '@bake-native/octane';\nimport { useLabel } from './label.ts';\nexport function Badge() @{\n  const label = useLabel();\n  <Text>{label}</Text>\n}\n",
      'packages/ui/src/label.ts':
        "import { useState } from 'octane';\nexport function useLabel() {\n  return useState('hi')[0];\n}\n",
    });
    await shows(t, join(root, 'packages/a'));
  }, 120_000);
});

test('bake dev -t web refuses a file outside the app and its packages', async (t) => {
  const root = workspace(t, {
    'packages/a/package.json': manifest('a', 'octane'),
    'packages/a/src/App.tsrx': OCTANE_PLAIN,
    'packages/a/src/note.txt': 'of the app',
  });
  const app = join(root, 'packages/a');
  const { url } = await dev(t, app);
  const own = await request(url, `${fsPath(join(app, 'src/note.txt'))}?raw`);
  assert.equal(own.status, 200);
  assert.match(own.body, /of the app/);

  const outside = [
    fsPath(join(root, 'secret.txt')),
    `${fsPath(app)}/../../secret.txt`,
    `${fsPath(app)}/%2e%2e/%2e%2e/secret.txt`,
    `${fsPath(app)}/..%5c..%5csecret.txt`,
    '/../../secret.txt',
    fsPath(join(repo, 'package.json')),
    `${fsPath(join(repo, 'packages/octane'))}/../../package.json`,
  ];
  for (const path of outside.flatMap((p) => [p, `${p}?raw`, `${p}?url`, `${p}?import&raw`])) {
    const { status, body } = await request(url, path);
    assert.ok(status === 403 || status === 404, `${path}: ${status}`);
    assert.ok(!body.includes(SECRET) && !body.includes('"packageManager"'), path);
  }
}, 120_000);
