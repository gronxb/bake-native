// bake build bakes a native first screen by rendering the app once in its layout preview
// (src/build.ts previewCommit). That render runs under the bake's traps (bake-prelude.js): a
// first render that reads a value a baked first screen cannot know (time, randomness, Intl, a
// dialog, the host's props) fails the build with one first-screen-read error per place in the
// app's sources, and an app that defers those reads to an effect bakes. Needs hermesc and cargo
// (the signal-engine stage of pnpm check).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/** Builds `files` (src/… → text, bake.config.ts) for mac with --bake: the mac target's report. */
function bake(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-first-screen-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const run = spawnSync(
    process.execPath,
    [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', root, '--target', 'mac', '--json'],
    { encoding: 'utf8', cwd: repo },
  );
  const report = JSON.parse(run.stdout).targets.mac;
  return {
    ...report,
    dist: join(root, 'dist/mac'),
    reads: (report.errors ?? [])
      .filter((e: any) => e.id === 'first-screen-read')
      .map((e: any) => [e.file, e.line, e.message.split('\n')[0]]),
    baked: existsSync(join(root, 'dist/mac/frame.baked')),
  };
}

test('every read in the first render fails the bake, one error per place in the sources', () => {
  const r = bake({
    'src/App.tsrx': `import { host } from '@bake-native/octane';
export function App() @{
  alert('Welcome');
  const year = new Date(Date.now()).getFullYear();
  const pick = Math.random();
  const price = new Intl.NumberFormat('en').format(12);
  const name = host.props.name ?? 'there';
  <text>{name + year + pick + price}</text>
}
`,
  });
  assert.equal(r.ok, false);
  assert.deepEqual(r.reads, [
    ['src/App.tsrx', 3, 'the first render reads alert()'],
    ['src/App.tsrx', 4, 'the first render reads Date.now()'],
    ['src/App.tsrx', 5, 'the first render reads Math.random()'],
    ['src/App.tsrx', 6, 'the first render reads Intl.NumberFormat'],
    ['src/App.tsrx', 7, 'the first render reads host.props.name'],
  ]);
  assert.equal(r.baked, false);
});

test('a root prop without a default fails the bake; with one, and reads moved to an effect, it bakes', () => {
  const missing = bake({ 'src/App.tsrx': `export function App({ name }) @{\n  <text>{'Hi ' + name}</text>\n}\n` });
  assert.equal(missing.ok, false);
  assert.deepEqual(missing.reads, [
    [
      'src/App.tsrx',
      1,
      "the root component's prop name has no default, and a baked first screen renders without the host's props",
    ],
  ]);
  const clean = bake({
    'src/App.tsrx': `import { useEffect, useState } from 'octane';
export function App({ name = 'Guest' }) @{
  const [now, setNow] = useState(0);
  useEffect(() => setNow(Date.now()), []);
  <text>{name + now}</text>
}
`,
  });
  assert.equal(clean.ok, true, JSON.stringify(clean.errors ?? clean.diagnostics));
  assert.equal(clean.baked, true);
});

test('a React first render is held to the same reads', () => {
  const r = bake({
    'src/App.tsx': `export function App() {
  return <bake-text>{String(Date.now())}</bake-text>;
}
`,
  });
  assert.equal(r.ok, false);
  assert.deepEqual(r.reads, [['src/App.tsx', 2, 'the first render reads Date.now()']]);
});

test('a React ErrorBoundary catching a render error fails the bake instead of baking the error fallback', () => {
  const r = bake({
    'src/App.tsx': `import { Component, type ReactNode } from 'react';
class AppBoundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) {
    return { err };
  }
  render() {
    return this.state.err ? <bake-text>{'Fallback: ' + this.state.err.message}</bake-text> : this.props.children;
  }
}
function Broken() {
  throw new Error('first frame render crash');
}
export function App() {
  return (
    <AppBoundary>
      <Broken />
    </AppBoundary>
  );
}
`,
  });
  assert.equal(r.ok, false);
  assert.equal(r.baked, false);
  assert.match((r.diagnostics ?? []).join('\n'), /AppBoundary.*first frame render crash/);
});

test('Strong also fails a read in module initialization', () => {
  const r = bake({
    'bake.config.ts': "export default { compiler: { strong: true }, targets: ['mac'] };",
    'src/App.tsrx': `const first = Date.now();\nexport function App() @{\n  <text>{first}</text>\n}\n`,
  });
  assert.equal(r.ok, false);
  assert.deepEqual(r.reads, [['src/App.tsrx', 1, 'the first render reads Date.now()']]);
});

test('each screen is baked from its own entry and held to the same reads', () => {
  const r = bake({
    'bake.config.ts':
      "export default { targets: ['mac'], screens: { home: { entry: './src/screens/Home.tsx', default: true }, about: { entry: './src/screens/About.tsx' } } };",
    'src/screens/Home.tsx': 'export default function Home() {\n  return <bake-text>Home</bake-text>;\n}\n',
    'src/screens/About.tsx':
      'export default function About() {\n  return <bake-text>{String(Date.now())}</bake-text>;\n}\n',
  });
  assert.equal(r.ok, false, JSON.stringify(r.diagnostics));
  assert.deepEqual(r.reads, [['src/screens/About.tsx', 2, 'the first render reads Date.now()']]);
});

const headless = process.env.BAKE_HEADLESS ?? join(repo, 'native/rust/target/release/bake_headless');
test.skipIf(!process.env.BAKE_HEADLESS && !existsSync(headless))(
  'Hermes adopts a baked button after a new leading sibling in the same order as a fresh mount',
  () => {
    const { dist, baked } = bake({
      'bake.config.ts': "export default { targets: ['mac'], resumable: true };",
      'src/App.tsx': `export function App() {
  const baking = (globalThis as any).__bakeBaking;
  return <bake-container>{!baking && <bake-text>First</bake-text>}<bake-container>Second</bake-container><bake-text>{baking ? 'Old' : null}</bake-text></bake-container>;
}
`,
    });
    assert.equal(baked, true);
    function launch(frame: string) {
      const run = spawnSync(
        headless,
        ['--bundle', join(dist, 'app.hbc'), '--baked', join(dist, frame), '--advance-ms', '10'],
        { encoding: 'utf8' },
      );
      assert.equal(run.status, 0, run.error?.message ?? run.stderr);
      return JSON.parse(run.stdout);
    }
    const fresh = launch('missing.baked');
    const adopted = launch('frame.baked');
    assert.equal(fresh.bakedLoaded, false);
    assert.equal(adopted.bakedLoaded, true);
    assert.deepEqual(adopted.frame0Texts, ['Second', 'Old']);
    assert.deepEqual(fresh.postIdleTexts, ['First', 'Second']);
    assert.deepEqual(adopted.postIdleTexts, fresh.postIdleTexts);
  },
);

for (const renderer of ['react', 'octane'] as const)
  test.skipIf(!process.env.BAKE_HEADLESS && !existsSync(headless))(
    `${renderer}: URL, URLSearchParams, AbortController and DOMException work in Hermes in a bundle without fetch()`,
    () => {
      const head = `import { useState } from '${renderer}';
import { Pressable, Text } from '@bake-native/${renderer}';
function answers() {
  const url = new URL('/a?b=1', 'https://example.com');
  url.searchParams.append('c', '2');
  const controller = new AbortController();
  let heard = 'nothing';
  controller.signal.addEventListener('abort', () => { heard = 'abort'; });
  controller.abort();
  const error = new DOMException('x', 'DataCloneError');
  return [
    url.href,
    new URLSearchParams('b=1').get('b'),
    heard,
    controller.signal.reason.name,
    controller.signal instanceof AbortSignal,
    error.name + error.code,
    'fetch' in globalThis,
  ].join(' ');
}
`;
      const state = `const [text, setText] = useState('Run');`;
      const view = `<Pressable onPress={() => setText(answers())}><Text>{text}</Text></Pressable>`;
      const built = bake({
        'package.json': JSON.stringify({ type: 'module', dependencies: { [renderer]: '*' } }),
        'bake.config.ts': "export default { targets: ['mac'], resumable: false };",
        ...(renderer === 'react'
          ? { 'src/App.tsx': `${head}export function App() {\n  ${state}\n  return ${view};\n}\n` }
          : { 'src/App.tsrx': `${head}export function App() @{\n  ${state}\n  ${view}\n}\n` }),
      });
      assert.equal(built.ok, true, JSON.stringify(built.errors));
      assert.equal(built.webFetch, false);
      const run = spawnSync(headless, ['--bundle', join(built.dist, 'app.hbc'), '--tap-text', 'Run'], {
        encoding: 'utf8',
      });
      assert.equal(run.status, 0, run.error?.message ?? run.stderr);
      assert.deepEqual(JSON.parse(run.stdout).postTapTexts, [
        'https://example.com/a?b=1&c=2 1 abort AbortError true DataCloneError25 false',
      ]);
    },
  );
