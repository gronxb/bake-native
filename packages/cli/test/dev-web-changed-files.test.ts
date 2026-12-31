// pnpm exec vitest run packages/cli/test/dev-web-changed-files.test.ts
//
// For every sequence of changed, new and deleted files of an app, after every round of `bake dev -t web` that passes,
// each module of the app that the running server gives out is the one that a server started fresh on the same files
// gives out. A new or deleted file compiles again only the modules with an import that now leads to another file, the
// modules whose `import.meta.glob` now matches other files, and the stylesheets.
//
// Not compared: the version marks in URLs, and rules in a stylesheet for classes that no file uses any more.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const SEED = Number(process.env.BAKE_TEST_SEED ?? 475);

type Renderer = 'react' | 'octane';
/** The files of the app by path; `null` deletes one. */
type Change = Record<string, string | null>;

const view = (renderer: Renderer, name: string, text: string, imports = '', body = '') =>
  renderer === 'react'
    ? `import { Text, View } from '@bake-native/react';\n${imports}export const ${name} = () => (\n  <View className="p-4"><Text>${text}</Text>${body}</View>\n);\n`
    : `import { Text, View } from '@bake-native/octane';\n${imports}export function ${name}() @{\n  <View className="p-4"><Text>{'${text}'}</Text>${body}</View>\n}\n`;
const word = (value: string) => `export const word = '${value}';\n`;
const paths = (map: Record<string, string[]>) => JSON.stringify({ compilerOptions: { paths: map } });

function appFiles(renderer: Renderer): Record<string, string> {
  const ext = renderer === 'react' ? 'tsx' : 'tsrx';
  const imports = [
    `import { Leaf } from './Leaf';`,
    `import { Screen } from './Screen';`,
    `import { word as label } from './label';`,
    `import { word as place } from './place';`,
    `import { word as aliased } from '@/words/one';`,
    `const pages = Object.keys(import.meta.glob('./pages/*.ts', { eager: true }));`,
    `const words = [label, place, aliased, ...pages].join(' ');\n`,
  ].join('\n');
  return {
    'package.json': JSON.stringify({
      name: 'app',
      private: true,
      type: 'module',
      dependencies: { [`@bake-native/${renderer}`]: '*', [renderer]: '*', tailwindcss: '*' },
    }),
    'tsconfig.json': paths({ '@/*': ['./src/*'] }),
    'postcss.config.mjs': `export default { plugins: { '@tailwindcss/postcss': {} } };\n`,
    // Writes down every module of the app that is compiled.
    'bake.config.ts': `import { appendFileSync } from 'node:fs';
export default {
  plugins: [
    {
      name: 'compiled',
      enforce: 'pre',
      transform(_: string, id: string) {
        if (process.env.COMPILED_LOG && /[\\\\/]src[\\\\/]/.test(id) && id.includes('bake-dev-files-'))
          appendFileSync(process.env.COMPILED_LOG, id + '\\n');
        return null;
      },
    },
  ],
};
`,
    'src/styles.css': `@import "tailwindcss/utilities.css" layer(utilities) source("./");\n`,
    [`src/App.${ext}`]: view(renderer, 'App', 'app', `${imports}`, '<Text>{words}</Text><Leaf /><Screen />'),
    [`src/Leaf.${ext}`]: view(renderer, 'Leaf', 'leaf'),
    [`src/Screen.${ext}`]: view(renderer, 'Screen', 'plain'),
    'src/label.ts': word('label'),
    'src/place/index.ts': word('folder'),
    'src/words/one.ts': word('one'),
    'src/others/one.ts': word('other one'),
    'src/pages/first.ts': word('first'),
  };
}

function install(root: string): void {
  const modules = join(root, 'node_modules');
  mkdirSync(join(modules, '@tailwindcss'), { recursive: true });
  for (const name of readdirSync(join(repo, 'node_modules')))
    symlinkSync(join(repo, 'node_modules', name), join(modules, name), 'junction');
  // This example installs Tailwind; the root package does not.
  const pkg = (name: string) => realpathSync(join(repo, 'examples/react-shadcn-base/node_modules', name));
  symlinkSync(pkg('tailwindcss'), join(modules, 'tailwindcss'), 'junction');
  symlinkSync(pkg('@tailwindcss/postcss'), join(modules, '@tailwindcss/postcss'), 'junction');
}

function write(root: string, change: Change): void {
  for (const [path, text] of Object.entries(change)) {
    if (text === null) rmSync(join(root, path));
    else {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  }
}

/** `bake dev -t web` on a new folder with `files`. */
async function startServer(files: Record<string, string>) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bake-dev-files-')));
  const log = join(root, '.compiled');
  install(root);
  write(root, files);
  const child = spawn(
    process.execPath,
    [join(repo, 'packages/cli/dist/bake.js'), 'dev', '--json', '--root', root, '-t', 'web', '--port', '0'],
    { cwd: root, env: { ...process.env, COMPILED_LOG: log }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const exited = new Promise<void>((done) => child.once('exit', () => done()));
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    child.kill();
    await exited;
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  };
  onTestFinished(close);
  let url = '';
  let output = '';
  let rest = '';
  const builds: any[] = [];
  const notices: string[] = [];
  let wake = () => {};
  child.stderr.on('data', (chunk) => (output += chunk));
  child.stdout.on('data', (chunk) => {
    output += chunk;
    const lines = (rest + chunk).split('\n');
    rest = lines.pop()!;
    for (const line of lines) {
      if (!line.startsWith('{')) continue;
      const event = JSON.parse(line);
      if (event.event === 'serve') url = event.url;
      if (event.event === 'build') builds.push(event);
      if (event.event === 'notice') notices.push(event.message);
    }
    wake();
  });
  /** The next round that knows `changed`. */
  const round = async (changed: string[]) => {
    const missing = new Set(changed);
    const end = Date.now() + 60_000;
    for (;;) {
      for (const file of missing) {
        const notice = notices.find((message) => message.startsWith(file + ' is native code'));
        if (notice) throw new Error(notice);
      }
      while (builds.length) {
        const build = builds.shift();
        for (const file of build.files) missing.delete(file);
        if (!missing.size && !builds.length) return build;
      }
      const left = end - Date.now();
      if (left <= 0) throw new Error(`no round for ${[...missing]}\n${output}`);
      await new Promise<void>((done) => {
        const timer = setTimeout(done, left);
        wake = () => {
          clearTimeout(timer);
          done();
        };
      });
    }
  };
  const compiled = () => {
    const names = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
    rmSync(log, { force: true });
    return [...new Set(names.map((id) => id.replaceAll('\\', '/').split('/src/').pop()!.split('?')[0]!))].sort();
  };
  return { root, close, round, compiled, url: () => url };
}
type Server = Awaited<ReturnType<typeof startServer>>;

/** The messages the page gets from the dev server. */
async function listen(server: Server) {
  const client = await (await fetch(new URL('/@vite/client', server.url()))).text();
  const token = /wsToken = "([^"]+)"/.exec(client)![1];
  const socket = new WebSocket(`${server.url().replace('http', 'ws')}?token=${token}`, 'vite-hmr');
  const messages: any[] = [];
  let wake = () => {};
  socket.addEventListener('message', (e) => {
    messages.push(JSON.parse(String(e.data)));
    wake();
  });
  await new Promise((done, fail) => {
    socket.addEventListener('open', done);
    socket.addEventListener('error', fail);
  });
  onTestFinished(() => socket.close());
  /** Whether the page had to load again for the round `build`. */
  return async (build: number): Promise<boolean> => {
    const isEnd = (m: any) => m.event === 'bake:released' && m.data.build === build;
    for (const end = Date.now() + 20_000; !messages.some(isEnd);) {
      assert.ok(Date.now() < end, `round ${build} was not given to the page`);
      await new Promise<void>((done) => {
        const timer = setTimeout(done, 1000);
        wake = () => {
          clearTimeout(timer);
          done();
        };
      });
    }
    const reload = messages.some((m) => m.type === 'full-reload');
    messages.length = 0;
    return reload;
  };
}

/** What the server gives out for every module of the app that the page loads. */
async function served(server: Server): Promise<Record<string, string>> {
  const root = server.root.replaceAll('\\', '/');
  const out: Record<string, string> = {};
  const load = async (url: string): Promise<void> => {
    const name = url.split('?')[0]!;
    if (name in out) return;
    out[name] = '';
    const answer = await fetch(new URL(url, server.url()), { headers: { 'sec-fetch-dest': 'script' } });
    const text = await answer.text();
    const code = text
      .replaceAll('\\\\', '/')
      .replaceAll(root, '<root>')
      .replace(/([?&])[tv]=\w+&?/g, '$1')
      .replace(/[?&](?=["'`])/g, '')
      .replace(/^\/\/# sourceMappingURL=.*$/gm, '');
    // The order of the names that one import gives is not fixed.
    out[name] = `${answer.status} ${name.startsWith('/.bake/') ? code.split(';').sort().join(';') : code}`;
    for (const [, next] of text.matchAll(/(?:from|import)\s*\(?\s*["'](\/(?:src|\.bake)\/[^"']+)["']/g))
      await load(next!);
  };
  await load('/.bake/web-entry.js');
  return out;
}

const rules = (sheet: string) => sheet.match(/\.[^{}]+\{[^{}]*\}/g) ?? [];

async function assertFresh(now: Record<string, string>, files: Record<string, string>, step: string): Promise<void> {
  const fresh = await startServer(files);
  try {
    const first = await fresh.round([]);
    assert.equal(first.ok, true, `${step}: a fresh server refuses these files\n${JSON.stringify(first)}`);
    const want = await served(fresh);
    assert.deepEqual(Object.keys(now).sort(), Object.keys(want).sort(), step);
    for (const [name, code] of Object.entries(want)) {
      if (!name.endsWith('.css')) assert.equal(now[name], code, `${step}: ${name}`);
      else
        for (const rule of rules(code)) assert.ok(rules(now[name]!).includes(rule), `${step}: ${name} lacks ${rule}`);
    }
  } finally {
    await fresh.close();
  }
}

interface Step {
  name: string;
  change: Change;
  /** The modules below `src` that are compiled, when the step is about that. */
  compiles?: string[];
  refused?: boolean;
  /** The page keeps its state. */
  stays?: boolean;
}

function steps(renderer: Renderer): Step[] {
  const ext = renderer === 'react' ? 'tsx' : 'tsrx';
  const App = `App.${ext}`;
  const sheet = 'styles.css';
  const files = appFiles(renderer);
  return [
    { name: 'a new file that nobody imports', change: { 'src/notes.ts': word('n') }, compiles: [sheet], stays: true },
    { name: 'that file goes', change: { 'src/notes.ts': null }, compiles: [sheet], stays: true },
    {
      name: 'a new file with a new class',
      change: { [`src/Unused.${ext}`]: view(renderer, 'Unused', 'u').replace('p-4', 'p-[37px]') },
      compiles: [sheet],
      stays: true,
    },
    {
      name: 'a platform file shadows another',
      change: { [`src/Screen.web.${ext}`]: view(renderer, 'Screen', 'web') },
      compiles: [App, `Screen.web.${ext}`, sheet],
    },
    { name: 'the platform file goes', change: { [`src/Screen.web.${ext}`]: null }, compiles: [App, sheet] },
    {
      name: 'a file with an extension that comes first',
      change: { 'src/label.js': word('from js') },
      compiles: [App, 'label.js', sheet],
    },
    { name: 'a file shadows a folder', change: { 'src/place.ts': word('file') }, compiles: [App, 'place.ts', sheet] },
    { name: 'a page that a pattern matches', change: { 'src/pages/second.ts': word('2') } },
    { name: 'that page goes', change: { 'src/pages/second.ts': null } },
    { name: 'an imported file goes', change: { [`src/Leaf.${ext}`]: null }, refused: true },
    { name: 'another file changes meanwhile', change: { 'src/place.ts': word('changed') }, refused: true },
    { name: 'the file is back with other text', change: { [`src/Leaf.${ext}`]: view(renderer, 'Leaf', 'back') } },
    { name: 'a rename', change: { 'src/label.js': null, 'src/label.ts': null, 'src/label.mjs': word('renamed') } },
    // These two are refused before the dev server hears of them.
    {
      name: 'package.json cannot be read, and another file changes',
      change: { 'package.json': '{', 'src/words/one.ts': word('first') },
      refused: true,
    },
    { name: 'package.json is back', change: { 'package.json': files['package.json']! }, refused: false },
    {
      name: 'the app goes, and another file changes',
      change: { [`src/${App}`]: null, 'src/words/one.ts': word('second') },
      refused: true,
    },
    { name: 'the app is back', change: { [`src/${App}`]: files[`src/${App}`]! }, refused: false },
    {
      name: 'other paths',
      change: { 'tsconfig.json': paths({ '@/words/*': ['./src/others/*'], '@/*': ['./src/*'] }) },
    },
    { name: 'the aliased file goes', change: { 'src/others/one.ts': null } },
    { name: 'the paths go', change: { 'tsconfig.json': null }, refused: true },
    { name: 'the paths are back', change: { 'tsconfig.json': paths({ '@/*': ['./src/*'] }) } },
  ];
}

/** Applies the steps one after the other, and compares with a fresh server after each round that passes. */
async function play(renderer: Renderer, history: Step[]): Promise<number> {
  const compared: Promise<void>[] = [];
  /** Fresh servers that start at the same time: they take most of the test. */
  const slots = Array.from({ length: 3 }, () => Promise.resolve());
  const files = appFiles(renderer);
  const server = await startServer(files);
  assert.equal((await server.round([])).ok, true);
  const reloads = await listen(server);
  server.compiled();
  for (const { name, change, compiles, refused, stays } of history) {
    write(server.root, change);
    for (const [path, text] of Object.entries(change)) {
      if (text === null) delete files[path];
      else files[path] = text;
    }
    const build = await server.round(Object.keys(change));
    if (refused !== undefined || compiles) assert.equal(build.ok, !refused, `${name}: ${JSON.stringify(build)}`);
    const compiled = server.compiled();
    if (!build.ok) continue;
    if (compiles) assert.deepEqual(compiled, [...compiles].sort(), name);
    const reloaded = await reloads(build.build);
    if (stays) assert.equal(reloaded, false, `${name}: the page loads again`);
    const [now, then] = [await served(server), { ...files }];
    server.compiled();
    const slot = compared.length % slots.length;
    const check = slots[slot]!.then(() => assertFresh(now, then, name));
    compared.push(check);
    slots[slot] = check.catch(() => {});
  }
  await Promise.all(compared);
  return compared.length;
}

/** Files that come, change and go in any order. A round with an import that leads to nothing is refused. */
function randomHistory(renderer: Renderer, seed: number, length: number): Step[] {
  let state = seed;
  const next = (n: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % n;
  };
  const ext = renderer === 'react' ? 'tsx' : 'tsrx';
  const names = [
    'src/label.ts',
    'src/label.js',
    'src/label.web.ts',
    'src/label/index.ts',
    'src/place.ts',
    'src/place/index.ts',
    'src/words/one.ts',
    'src/words/one.js',
    'src/others/one.ts',
    'src/pages/second.ts',
    'src/unused.ts',
  ];
  const here = new Set(Object.keys(appFiles(renderer)));
  return Array.from({ length }, (_, n) => {
    const change: Change = {};
    for (let i = 0; i <= next(3); i++) {
      const name = names[next(names.length)]!;
      if (name in change) continue;
      const goes = here.has(name) && next(2) === 0;
      change[name] = goes ? null : word(`${n}.${i}`);
      if (goes) here.delete(name);
      else here.add(name);
    }
    if (next(6) === 0)
      change['tsconfig.json'] = paths({ ...(next(2) && { '@/words/*': ['./src/others/*'] }), '@/*': ['./src/*'] });
    if (next(6) === 0) change[`src/Leaf.${ext}`] = view(renderer, 'Leaf', `leaf ${n}`);
    return { name: `seed ${seed}, step ${n}: ${JSON.stringify(change)}`, change };
  });
}

for (const renderer of ['react', 'octane'] as const) {
  test(`${renderer}: web plugin inputs with native extensions reload on edit`, async () => {
    const files = appFiles(renderer);
    const inputs = ['title.swift', 'title.kt', 'title.rs'];
    for (const input of inputs) files[input] = 'original';
    files['unrelated.swift'] = 'original';
    files['bake.config.ts'] = `import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
export default {
  vite: { plugins: [{
    name: 'native-label',
    transform(code: string, id: string) {
      if (!id.endsWith('/src/label.ts') || !code.includes('label')) return;
      const label = ${JSON.stringify(inputs)}.map(name => {
        const file = resolve(name);
        this.addWatchFile(file);
        return readFileSync(file, 'utf8');
      }).join('-');
      return code.replace('label', label);
    }
  }] }
};`;
    const server = await startServer(files);
    const first = await server.round([]);
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.match((await served(server))['/src/label.ts']!, /original-original-original/);
    for (const input of inputs) {
      files[input] = 'edited';
      write(server.root, { [input]: 'edited' });
      assert.equal((await server.round([input])).ok, true);
      const now = await served(server);
      assert.match(now['/src/label.ts']!, /edited/);
      await assertFresh(now, files, input);
    }
    write(server.root, { 'unrelated.swift': 'edited' });
    await assert.rejects(server.round(['unrelated.swift']), /unrelated\.swift is native code: rebuild the host app/);
    // Once the transform stops reading these inputs, the normal native notice returns.
    write(server.root, { 'src/label.ts': word('plain') });
    assert.equal((await server.round(['src/label.ts'])).ok, true);
    assert.match((await served(server))['/src/label.ts']!, /plain/);
    write(server.root, { 'title.swift': 'detached' });
    await assert.rejects(server.round(['title.swift']), /title\.swift is native code: rebuild the host app/);
    await server.close();
    assert.equal(existsSync(server.root), false);
  }, 120_000);

  test(
    `${renderer}: a new or deleted file compiles only what it touches`,
    () => play(renderer, steps(renderer)),
    240_000,
  );
  test(`${renderer}: any sequence of changes`, async () => {
    // Fewer would say little: a refused round is not compared.
    assert.ok((await play(renderer, randomHistory(renderer, SEED, 14))) >= 6);
  }, 240_000);
}
