// One run of `bake check` or `bake build` reports every refused tag of every file together with the CSS errors,
// each once and at its place.
//   pnpm exec vitest run packages/cli/test/every-error.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';

const repo = resolve(import.meta.dirname, '../../..');
const bake = join(repo, 'packages/cli/dist/bake.js');

const styles = `.bad { display: table }
.a > view, text { color: red }
`;
const inStyles = [
  'css-display-table src/styles.css:1:8',
  'css-primitive-selector src/styles.css:2:12',
  'css-primitive-selector src/styles.css:2:6',
];

const apps = {
  react: {
    files: {
      'App.tsx': `import { createElement } from 'react';
import './styles.css';
import { Second } from './Second';
export function App() {
  return (
    <view>
      <div /><div />
      {/* bake-allow element-table: a comment does not allow a tag */}
      <table />
      <input type="checkbox" />
      {createElement(
        'view',
      )}
      <Second />
    </view>
  );
}
`,
      'Second.tsx': `export const Second = () => (
  <view>
    <iframe /><typo />
  </view>
);
`,
    },
    errors: [
      'element-create src/App.tsx:11:8',
      'element-div src/App.tsx:7:14',
      'element-div src/App.tsx:7:7',
      'element-iframe src/Second.tsx:3:5',
      'element-input src/App.tsx:10:14',
      'element-table src/App.tsx:9:7',
      'element-unknown src/Second.tsx:3:15',
    ],
    native: [],
  },
  octane: {
    files: {
      'App.tsrx': `import { useRef } from 'octane';
import './styles.css';
import { Second } from './Second.tsrx';
export function App() @{
  const box = useRef(null);
  <>
    <style>
      .a > view { color: red }
    </style>
    <div /><div />
    <table />
    <input type="checkbox" />
    <view ref={box} onClick={() => box.current?.scrollTo(0)} />
    <Second />
  </>
}
`,
      'Second.tsrx': `export function Second() @{
  <view>
    <iframe /><typo />
  </view>
}
`,
    },
    errors: [
      'css-primitive-selector src/App.tsrx:8:12',
      'element-div src/App.tsrx:10:12',
      'element-div src/App.tsrx:10:5',
      'element-iframe src/Second.tsrx:3:5',
      'element-input src/App.tsrx:12:12',
      'element-table src/App.tsrx:11:5',
      'element-unknown src/Second.tsrx:3:15',
    ],
    // A browser has the method.
    native: ['element-ref-member src/App.tsrx:13:49'],
  },
};

// Each refused declaration stands after what moves its place in the compiled CSS. `«` marks the place.
// A column counts UTF-16 code units: the emoji is two.
const places = {
  react: {
    'App.tsx': `import './places.css';
export function App() {
  return (
    <view>
      <text>가나다😀</text><text style={«{ color: 'red', filter: 'blur(3px)' }}>a</text>
    </view>
  );
}
`,
  },
  octane: {
    'App.tsrx': `import './places.css';
// <style>.d { «float: left }</style>
function Inner() @{
  <>
    <style>.d { «float: left }</style>
    <view class="d" />
  </>
}
export function App() @{
  <>
    <style>.one { «float: left }
      .a.b .c > .a:hover, .b { color: red; «display: table }
      .a { color: red } .gone { color: red } .b { «display: table }
      .c {
        color:
          red;
        margin:
          1px
          2px; «display:
          table;
      }
      .é::before { content: "가나다😀"; «display: table }
      :global(.a) .b { «display: table }
      @keyframes spin { from { «float: left } to { opacity: 1 } }
      .a { /* .b { */ animation: spin 1s; «display: table }
    </style>
    <view class="a b c é one"><text>https://a.b</text></view><style>.b.c { «float: right }</style>
    <Inner />
  </>
}
`,
  },
};
const placesCss = `.a.b .c > .a:hover, .b { color: red; «display: table }
.a { color: red } .b { «display: table }
.c {
  color:
    red; «display: table;
}
.é::before { content: "가나다😀"; «display: table }
`;

const at = (e: any) => `${e.file}:${e.line}:${e.column}`;

function run(files: Record<string, string>, command: string, targets: readonly string[]) {
  const root = mkdtempSync(join(tmpdir(), 'bake-every-error-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, 'src', name), text);
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [bake, command, '--root', root, '-t', targets.join(), '--json'],
    { cwd: repo, encoding: 'utf8' },
  );
  assert.equal(status, 1, stderr + stdout);
  return { root, results: JSON.parse(stdout || stderr).targets };
}

describe.each(Object.entries(apps))('%s', (_, { files, errors, native }) => {
  // Both take the same way, and `build` also writes files.
  test.each([
    ['check', ['web', 'ios', 'android', 'mac', 'windows']],
    ['build', ['web', 'android']],
  ] as const)(
    'bake %s reports every error once',
    (command, targets) => {
      const { root, results } = run({ ...files, 'styles.css': styles }, command, targets);
      for (const target of targets) {
        const found = results[target].errors.map((e: any) => `${e.id} ${at(e)}`);
        const expected = [...inStyles, ...errors, ...(target === 'web' ? [] : native)];
        assert.deepEqual(found.sort(), expected.sort(), `${target}: ${JSON.stringify(results[target])}`);
        assert.ok(!existsSync(join(root, 'dist', target)), `${target}: a refused build writes nothing`);
      }
    },
    120_000,
  );
});

test.each(Object.entries(places))(
  '%s: a CSS error names its line and column in the file',
  (_, app) => {
    const marked: Record<string, string> = { ...app, 'places.css': placesCss };
    const files = Object.fromEntries(Object.entries(marked).map(([name, text]) => [name, text.replaceAll('«', '')]));
    const expected = Object.entries(marked).flatMap(([name, text]) =>
      text
        .split('\n')
        .flatMap((line, i) =>
          line.includes('«') && !line.startsWith('//') ? [`src/${name}:${i + 1}:${line.indexOf('«') + 1}`] : [],
        ),
    );
    const targets = ['web', 'ios'];
    const { results } = run(files, 'check', targets);
    for (const target of targets)
      assert.deepEqual(results[target].errors.map(at).sort(), [...expected].sort(), JSON.stringify(results[target]));
  },
  120_000,
);
