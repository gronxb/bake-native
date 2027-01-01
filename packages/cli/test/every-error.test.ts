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

describe.each(Object.entries(apps))('%s', (_, { files, errors, native }) => {
  // Both take the same way, and `build` also writes files.
  test.each([
    ['check', ['web', 'ios', 'android', 'mac', 'windows']],
    ['build', ['web', 'android']],
  ] as const)(
    'bake %s reports every error once',
    (command, targets) => {
      const root = mkdtempSync(join(tmpdir(), 'bake-every-error-'));
      onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
      symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
      mkdirSync(join(root, 'src'));
      for (const [name, text] of Object.entries({ ...files, 'styles.css': styles }))
        writeFileSync(join(root, 'src', name), text);
      const { status, stdout, stderr } = spawnSync(
        process.execPath,
        [bake, command, '--root', root, '-t', targets.join(), '--json'],
        { cwd: repo, encoding: 'utf8' },
      );
      assert.equal(status, 1, stderr + stdout);
      const results = JSON.parse(stdout || stderr).targets;
      for (const target of targets) {
        const found = results[target].errors.map((e: any) => `${e.id} ${e.file}:${e.line}:${e.column}`);
        const expected = [...inStyles, ...errors, ...(target === 'web' ? [] : native)];
        assert.deepEqual(found.sort(), expected.sort(), `${target}: ${JSON.stringify(results[target])}`);
        assert.ok(!existsSync(join(root, 'dist', target)), `${target}: a refused build writes nothing`);
      }
    },
    120_000,
  );
});
