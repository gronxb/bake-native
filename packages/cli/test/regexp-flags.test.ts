// pnpm exec vitest run packages/cli/test/regexp-flags.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SUPPORT } from '@bake-native/compiler';
import { onTestFinished, test } from 'vitest';
import { preflight } from '../src/build.ts';
import { buildNativeSources } from '../src/build-sources.ts';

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

/** The findings of a native build, as `rule file:line`. */
async function findings(root: string, target: string): Promise<string[]> {
  const options = {
    command: 'build',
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
  try {
    await buildNativeSources({ ...options, ...pre.opts }, pre.gen, target, pre.tools);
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
