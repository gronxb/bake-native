// #487, #580: markup a renderer refuses while it compiles is reported with its rule id and position,
// like every other fail-closed error, so `bake build --json` can name it.
//   pnpm exec vitest run packages/cli/test/renderer-error-rules.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';
import { lowerViews as lowerOctane } from '../../octane/compiler/lower-views.ts';
import { lowerViews as lowerReact } from '../../react/compiler/intrinsics.ts';

const repo = resolve(import.meta.dirname, '../../..');
const renderers = [
  { name: 'react', ext: 'tsx', open: 'export function App() { return (\n', close: '\n); }', lower: lowerReact },
  { name: 'octane', ext: 'tsrx', open: 'export function App() @{\n', close: '\n}', lower: lowerOctane },
] as const;

/** [rule, subject, line, column (from 0), markup from line 2 on] */
const refused: [string, string, number, number, string][] = [
  ['element-div', 'div', 3, 2, '<view>\n  <div />\n</view>'],
  ['element-unknown', 'typo', 2, 6, '<view><typo /></view>'],
  ['element-unknown', 'bake-container', 2, 6, '<view><bake-container /></view>'],
  ['element-image', 'image', 3, 2, '<svg>\n  <image />\n</svg>'],
  ['element-svg-context', 'path', 2, 6, '<view><path /></view>'],
  ['element-input', 'input', 3, 9, '<view>\n  <input type="checkbox" />\n</view>'],
];

describe.each(renderers)('$name', ({ name, ext, open, close, lower }) => {
  // React leaves its own internal tags to a later check.
  const cases = name === 'react' ? refused.filter(([, tag]) => !tag.startsWith('bake-')) : refused;
  test.each(cases)('the error for %s <%s> carries its rule and position', (rule, subject, line, column, markup) => {
    const file = 'App.' + ext;
    let error: any;
    try {
      lower(open + markup + close, file, 'ios');
    } catch (e) {
      error = e;
    }
    assert.ok(error, 'refused');
    assert.deepEqual([error.rule, error.subject, error.loc], [rule, subject, { file, line, column }]);
    assert.ok(error.message.startsWith(`${file}:${line}: `), error.message);
  });

  test('bake build --json reports the rule and the position', () => {
    const root = mkdtempSync(join(tmpdir(), 'bake-error-rules-'));
    onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
    symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src/App.' + ext), open + '<view>\n  <div />\n</view>' + close);
    const bake = join(repo, 'packages/cli/dist/bake.js');
    const { stdout, stderr } = spawnSync(process.execPath, [bake, 'build', '--root', root, '-t', 'web', '--json'], {
      cwd: repo,
      encoding: 'utf8',
    });
    const { errors } = JSON.parse(stdout || stderr).targets.web;
    assert.deepEqual(
      errors.map((e: any) => [e.id, e.subject, e.file, e.line, e.column]),
      [['element-div', 'div', 'src/App.' + ext, 3, 3]],
      stdout,
    );
    assert.match(errors[0].message, /^<div> .*\(element-div\)\.$/);
  }, 60_000);
});

test("react: createElement('view') carries its rule and position", () => {
  const source = `import { createElement } from 'react';
export const App = () =>
  createElement('view');
`;
  assert.throws(
    () => lowerReact(source, 'App.tsx', 'ios'),
    (error: any) => {
      assert.deepEqual(
        [error.rule, error.subject, error.loc],
        ['element-create', 'view', { file: 'App.tsx', line: 3, column: 2 }],
      );
      assert.equal(error.message, "App.tsx:3: Use JSX <view> or <View> instead of createElement('view').");
      return true;
    },
  );
});

test('octane: a ref member the host does not have carries its rule and position', () => {
  const source = `import { useRef } from 'octane';
export function App() @{
  const box = useRef(null);
  <view ref={box} onClick={() => box.current?.scrollTo(0)} />
}`;
  assert.throws(
    () => lowerOctane(source, 'App.tsrx', 'ios'),
    (error: any) => /^element-/.test(error.rule) && error.loc.line === 4 && error.message.startsWith('App.tsrx:4: '),
  );
});

test('octane: the error for one ref member carries the others of the file', () => {
  const source = `import { useRef } from 'octane';
export function App() @{
  const box = useRef(null);
  const reset = () => {
    box.current.scrollTop = 0;
    box.current['scrollLeft'] += 1;
  };
  <view ref={box} onClick={reset} />
}`;
  assert.throws(
    () => lowerOctane(source, 'App.tsrx', 'ios'),
    (error: any) => {
      assert.deepEqual(
        [error, ...error.more].map((e) => [e.rule, e.subject, e.loc.line]),
        [
          ['element-ref-member', 'scrollTop', 5],
          ['element-ref-member', 'scrollLeft', 6],
        ],
      );
      return true;
    },
  );
});
