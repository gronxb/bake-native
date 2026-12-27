import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { lintCSS } from '../src/build-checks.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));

for (const [extension, source] of [
  ['tsx', 'export function App() { return <iframe />; }'],
  ['tsrx', 'export function App() @{ <iframe /> }'],
  ['tsrx', 'export function App() @{ <><style>.bad { display: table }</style><iframe class="bad" /></> }'],
]) {
  test(`web and native reject the same host and CSS in App.${extension} (${source.includes('<style>') ? 'scoped' : 'sheet'})`, () => {
    const root = mkdtempSync(join(tmpdir(), 'bake-support-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'App.' + extension), source);
    if (!source.includes('<style>')) writeFileSync(join(root, 'src/styles.css'), '.bad { display: table }');
    const result = spawnSync(
      process.execPath,
      [join(repo, 'packages/cli/dist/bake.js'), 'check', '--root', root, '-t', 'web,windows', '--json'],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 1, result.stderr + result.stdout);
    const { targets } = JSON.parse(result.stdout);
    for (const target of ['web', 'windows']) {
      assert.deepEqual(
        targets[target].errors?.map((e) => e.id).sort(),
        ['css-display-table', 'element-iframe'],
        JSON.stringify(targets[target]),
      );
    }
  }, 90_000);
}

test('a finding in the style of a component says what is checked and the way out', () => {
  const css = 'x { filter: blur(3px) }';
  const found = lintCSS({
    sources: [
      { file: 'App.tsx', line: 4, css },
      { file: 'App.tsx', line: 9, css, component: true },
    ],
    target: 'android',
  });
  assert.deepEqual(
    found.map((d) => [
      d.id,
      d.line,
      d.message.endsWith('write a wrapper that passes it on as `style={props.look}` (css-filter-function).'),
    ]),
    [
      ['css-filter-function', 4, false],
      ['css-filter-function', 9, true],
    ],
  );
}, 90_000);

test('web accepts portable backdrop blur and still rejects unsupported filters', () => {
  const sources = [
    { file: 'glass.css', css: '.glass { backdrop-filter: blur(8px) }' },
    { file: 'mixed.css', css: '.mixed { backdrop-filter: blur(8px) saturate(1.5) }' },
  ];
  const errors = lintCSS({ sources, target: 'web' });
  assert.deepEqual(
    errors.map(({ file, id }) => [file, id]),
    [['mixed.css', 'css-backdrop-filter']],
  );
}, 90_000);
