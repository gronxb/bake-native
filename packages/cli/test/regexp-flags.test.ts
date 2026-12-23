// pnpm exec vitest run packages/cli/test/regexp-flags.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSync, SUPPORT, VISITOR_KEYS } from '@bake-native/compiler';
import { onTestFinished, test } from 'vitest';
import { preflight } from '../src/build.ts';
import { type NativeDevState } from '../src/build-hmr.ts';
import { buildNativeSources } from '../src/build-sources.ts';
import { sha256 } from '../src/native-chunks.ts';
import { createNativeHmrGraph, tryIncrementalNativeHmr } from '../src/native-hmr-incremental.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

function project(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), 'bake-regexp-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(folder, 'node_modules'), 'junction');
  const root = join(folder, 'app');
  for (const [name, text] of Object.entries({ 'package.json': '{"type":"module"}', ...files })) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

/** The bundle of `bake build` or `bake dev`, with every check, before Hermes compiles it. */
async function bundle(root: string, target: string, command = 'build') {
  const options = {
    command,
    root,
    out: join(root, 'dist'),
    targets: [target],
    hermesc: null,
    hermescFlags: '-O0',
    aotCheck: true,
    viewport: '393x852',
    json: true,
    locales: [],
    styles: [],
  };
  const pre = await preflight(options);
  const opts: Record<string, any> = { ...options, ...pre.opts, ...(command === 'dev' && { bake: false, hmr: {} }) };
  return { opts, tools: pre.tools, sources: await buildNativeSources(opts, pre.gen, target, pre.tools) };
}

/** The findings of a native build, as `rule file:line`. */
async function findings(root: string, target: string, command?: string): Promise<string[]> {
  try {
    await bundle(root, target, command);
    return [];
  } catch (e: any) {
    if (!e.errors?.[0]?.rule) throw e;
    return e.errors.map((d: any) => `${d.rule} ${d.loc.file.replaceAll('\\', '/')}:${d.loc.line}`).sort();
  }
}

const LIBRARY = {
  'node_modules/words/package.json': '{"name":"words","version":"1.0.0","type":"module","exports":"./index.js"}',
  'node_modules/words/index.js': `// Letters.
export const letter = /[\\p{L}--[a-z]]/v;
`,
};
const APPS = {
  react: ['src/App.tsx', `export function App() {\n  return <text>{String(checks())}</text>;\n}\n`],
  octane: ['src/App.tsrx', `export function App() @{\n  <text>{String(checks())}</text>\n}\n`],
} as const;

test.for([
  ['react', 'android'],
  ['octane', 'ios'],
] as const)(
  '%s on %s refuses the v flag of a literal, a constructor and a library',
  { timeout: 120_000 },
  async ([renderer, target]) => {
    const [file, app] = APPS[renderer];
    const root = project({
      ...LIBRARY,
      [file]: `import { letter } from 'words';
import { own, made } from './own';
const checks = () => [letter, own, made('a')].map((r) => r.test('A'));
${app}`,
      'src/own.ts': `export const own = /^\\p{Lu}$/v;
export const made = (source: string) =>
  new RegExp(source, 'gv');
`,
    });
    assert.deepEqual(await findings(root, target), [
      'regexp-flag node_modules/words/index.js:2',
      'regexp-flag src/own.ts:1',
      'regexp-flag src/own.ts:3',
    ]);
  },
);

test('a library that tests for the v flag builds', { timeout: 120_000 }, async () => {
  const [file, app] = APPS.react;
  const root = project({
    'node_modules/words/package.json': LIBRARY['node_modules/words/package.json'],
    'node_modules/words/index.js': `let flags = 'v';
try { new RegExp('[a--b]', 'v'); } catch { flags = 'u'; }
export const letter = new RegExp('\\\\p{L}', flags);
`,
    [file]: `import { letter } from 'words';\nconst checks = () => letter.test('A');\n${app}`,
  });
  assert.deepEqual(await findings(root, 'ios'), []);
});

/** A test for the flag with a literal, as a library writes it. */
const literalTest = (name: string) => `export let ${name}: RegExp;
try {
  ${name} = /[a--${name}]/v;
} catch {
  ${name} = /[b-z]/u;
}
`;

test.for(['build', 'dev'])('bake %s accepts a literal only in a try block', { timeout: 120_000 }, async (command) => {
  const [file, app] = APPS.react;
  const root = project({
    [file]: `import { ok } from './ok';
import { r, later } from './wrong';
const checks = () => [ok, r, later()].map((x) => x.test('A'));
${app}`,
    'src/ok.ts': literalTest('ok'),
    'src/wrong.ts': `export let r = /a/u;
export let later = () => r;
try {
  later = () => /[a--b]/v;
  r = JSON.parse('0');
} catch {
  r = /[a--c]/v;
} finally {
  r = /[a--d]/v;
}
try {
  r = /[a--e]/v;
} finally {
  r.lastIndex = 0;
}
`,
  });
  assert.deepEqual(await findings(root, 'ios', command), [
    'regexp-flag src/wrong.ts:12',
    'regexp-flag src/wrong.ts:4',
    'regexp-flag src/wrong.ts:7',
    'regexp-flag src/wrong.ts:9',
  ]);
});

/** Asserts that the literal of `literalTest(name)` is a constructor call in `code`, and that no literal
 *  has a flag Hermes does not have. Hermes refuses the whole script for one, also in a `try`. */
function assertRewritten(code: string, name: string, where: string) {
  assert.match(code, new RegExp(`new RegExp\\((["'\`])\\[a--${name}\\]\\1, (["'\`])v\\2\\)`), where);
  const { program, errors } = parseSync('bundle.js', code, { sourceType: 'script' });
  assert.deepEqual(errors, [], where);
  const raw: string[] = [];
  const visit = (node: any) => {
    if (
      node.type === 'Literal' &&
      node.regex &&
      [...node.regex.flags].some((f) => !SUPPORT.globals.regexpFlags.includes(f))
    )
      raw.push(node.raw);
    for (const key of VISITOR_KEYS[node.type] ?? []) for (const child of [node[key]].flat()) if (child) visit(child);
  };
  visit(program);
  assert.deepEqual(raw, [], where);
}

// The rule lets a literal in a `try` pass because the bundler writes it as a constructor call.
test('bake build leaves no literal with the v flag in the app or a worker', { timeout: 120_000 }, async () => {
  const [file, app] = APPS.react;
  const { sources } = await bundle(
    project({
      [file]: `import { own } from './own';
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const checks = () => [own.test('A'), worker];
${app}`,
      'src/own.ts': literalTest('own'),
      'src/worker.ts': `${literalTest('job')}self.onmessage = (e) => self.postMessage(job.test(e.data));\n`,
    }),
    'ios',
  );
  assertRewritten(sources.js, 'own', 'app');
  const [worker] = sources.bundle.workerChunks as any[];
  assertRewritten(worker.code, 'job', 'worker');
});

test('bake dev sends no literal with the v flag, at the start or after a save', { timeout: 120_000 }, async () => {
  const [file, app] = APPS.react;
  const root = project({
    'node_modules/words/package.json': LIBRARY['node_modules/words/package.json'],
    'node_modules/words/index.js': literalTest('lib').replace(': RegExp', ''),
    [file]: `import { lib } from 'words';
import { own } from './own';
const checks = () => [lib, own].map((r) => r.test('A'));
${app}`,
    'src/own.ts': literalTest('own'),
  });
  const { opts, tools, sources } = await bundle(root, 'ios', 'dev');
  assertRewritten(sources.js, 'own', 'first bundle');
  assertRewritten(sources.js, 'lib', 'library in the first bundle');

  const dev = sources.dev!;
  const state: NativeDevState = {
    target: 'ios',
    modules: new Map(dev.modules.map((m) => [m.id, m.hash])),
    css: sources.css,
    base: sha256('full-base'),
    dir: join(root, 'dist/ios'),
    capabilities: sources.bundle.capabilities,
    incremental: createNativeHmrGraph({
      opts,
      target: 'ios',
      dev,
      stylesSources: sources.stylesSources,
      capabilities: sources.bundle.capabilities,
      direct: sources.bundle.direct,
      nativeModuleNames: sources.support.linked,
      viewTags: sources.viewTags,
      hasIntl: Boolean(sources.bundle.intl),
      hasWorkers: false,
      assetEntries: sources.bundle.images.assets,
      loadedModules: sources.bundle.loadedModules,
    }),
  };
  writeFileSync(join(root, 'src/own.ts'), literalTest('own').replace('[a--own]', '[a--saved]'));
  let reason = '';
  const patch = await tryIncrementalNativeHmr(
    { ...opts, changedFiles: ['src/own.ts'], onIncrementalFallback: (r: string) => (reason = r) },
    'ios',
    tools,
    state,
  );
  assert.equal(patch?.kind, 'patch', reason);
  assertRewritten((patch as any).hbc.toString('utf8'), 'saved', 'patch');
});

test('the list has the flags hermesc accepts, and no pattern without the v flag is refused', (t) => {
  const hermesc = process.env.BAKE_HERMESC;
  if (!hermesc) return t.skip('BAKE_HERMESC is not set');
  // Syntax newer than ES2018, which the bundler keeps as it is written.
  const patterns = ['(?<a>x)|(?<a>y)', '(?i:x)y', '(?-i:x)y', '(?<=x)y', '(?<!x)y', '\\p{Script=Garay}', '\\p{RGI}'];
  const flags = [...'abcdefghijklmnopqrstuvwxyz'];
  const literals = [...flags.map((flag) => `/a/${flag}`), ...patterns.map((pattern) => `/${pattern}/u`)];
  const folder = mkdtempSync(join(tmpdir(), 'bake-regexp-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const source = join(folder, 'literals.js');
  writeFileSync(source, literals.map((literal) => `f(${literal});`).join('\n'));
  const { stderr } = spawnSync(
    hermesc,
    ['-emit-binary', '-ferror-limit=0', '-out', join(folder, 'literals.hbc'), source],
    { encoding: 'utf8' },
  );
  const refused = new Set([...stderr.matchAll(/literals\.js:(\d+):\d+: error/g)].map((m) => literals[+m[1] - 1]));
  assert.deepEqual(
    flags.filter((flag) => !refused.has(`/a/${flag}`)),
    SUPPORT.globals.regexpFlags,
  );
  // An unknown property is an error in every engine: it shows that the list is read.
  assert.deepEqual([...refused].slice(-1), ['/\\p{RGI}/u']);
  assert.equal(refused.size, flags.length - SUPPORT.globals.regexpFlags.length + 1);
});
