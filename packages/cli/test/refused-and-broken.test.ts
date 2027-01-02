// What `bake` refuses in an app stands beside the error that ended the bundle: a syntax error hides no other error, and
// no other error hides it. Each one is said once.
//   pnpm exec vitest run packages/cli/test/refused-and-broken.test.ts
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, onTestFinished, test } from 'vitest';
import { throwFindings } from '../src/build-checks.ts';

const repo = resolve(import.meta.dirname, '../../..');

function project(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-refused-and-broken-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, 'src', name), text);
  return root;
}

function bake(files: Record<string, string>, command: string, targets = 'web,ios', root = project(files)) {
  const args = [join(repo, 'packages/cli/dist/bake.js'), command, '--root', root, '-t', targets, '--json'];
  return new Promise<any>((done) => execFile(process.execPath, args, { cwd: repo }, (_, out) => done(JSON.parse(out))));
}

const UNCLOSED = '<view><text>a</text>';
const css = { 's.css': '.r view { color: red }\n' };
const selector = /^src\/s\.css:1:4: error: view is a primitive/;
const tag = /^src\/App\.tsr?x:\d+:\d+: error: <div> is not supported/;

/** An error of the bundler starts with the name of its file. On Windows the whole path of the file can stand there. */
const startsWith = (error: RegExp) =>
  new RegExp(`^${process.platform === 'win32' ? '(?:[A-Z]:/[^:]*/src/)?' : ''}${error.source}`);

// What the parser says, and where it names the file.
const shapes: Record<string, [react: boolean, broken: string, error: RegExp]> = {
  'react, a tag that is not closed': [
    true,
    `export const Part = () => ${UNCLOSED};\n`,
    /: error: .*Unexpected token[^]*src\/Part\.tsx:1:\d+/,
  ],
  'react, a name that is there twice': [
    true,
    'const a = 1;\nconst a = 2;\nexport const Part = () => <text>{a}</text>;\n',
    startsWith(/Part\.tsx:\d:7: error: .*has already been declared/),
  ],
  'octane, a tag that is not closed': [
    false,
    `export function Part() @{\n  ${UNCLOSED}\n}\n`,
    startsWith(/Part\.tsrx:\d+:\d+: error: Unclosed tag '<view>'/),
  ],
  'octane, `await` in a component': [
    false,
    'export function Part() @{\n  const a = await 1;\n  <text>{a}</text>\n}\n',
    startsWith(/Part\.tsrx:2:\d+: error: `await` is only allowed/),
  ],
};

describe.each(Object.entries(shapes))('%s', (_, [react, broken, error]) => {
  const ext = react ? 'tsx' : 'tsrx';
  const app = (head: string, body: string) =>
    `import { Part } from './Part${react ? '' : '.tsrx'}';\n${head}` +
    (react ? `export const App = () => ${body};\n` : `export function App() @{ ${body} }\n`);
  const kinds: Record<string, [files: Record<string, string>, refused: RegExp[]]> = {
    'a CSS error': [{ [`App.${ext}`]: app("import './s.css';\n", '<view><Part /></view>'), ...css }, [selector]],
    'two refused tags': [{ [`App.${ext}`]: app('', '<view><div /><div /><Part /></view>') }, [tag, tag]],
    both: [{ [`App.${ext}`]: app("import './s.css';\n", '<view><div /><Part /></view>'), ...css }, [selector, tag]],
  };
  test.each(Object.entries(kinds))(
    'and %s',
    async (_, [files, refused]) => {
      const expected = [...refused, error];
      await Promise.all(
        ['check', 'build'].map(async (command) => {
          const report = await bake({ ...files, [`Part.${ext}`]: broken }, command);
          assert.deepEqual(report.diagnostics, [], 'nothing is said again beside the targets');
          for (const target of ['web', 'ios']) {
            const lines: string[] = report.targets[target].diagnostics;
            const all = `${command} ${target}:\n${lines.join('\n')}`;
            assert.equal(lines.length, expected.length, all);
            assert.equal(new Set(lines).size, lines.length, all);
            for (const one of expected)
              assert.ok(
                lines.some((line) => one.test(line)),
                `${one} is not in ${all}`,
              );
          }
        }),
      );
    },
    60_000,
  );
});

// The bundler says of both imports that they have no file. One of them has one for another platform.
describe.each(['react', 'octane'] as const)('%s', (renderer) => {
  const [ext, from] = renderer === 'react' ? ['tsx', ''] : ['tsrx', '.tsrx'];
  const component = (name: string, body: string) =>
    renderer === 'react' ? `export const ${name} = () => ${body};\n` : `export function ${name}() @{ ${body} }\n`;
  const missing = /^src\/App\.tsr?x:1:1: error: `\.\/Only` has no file for (?:web|ios)/;

  test('an import without a file for the platform hides no other import without a file', async () => {
    const files = {
      [`App.${ext}`]: `import { Only } from './Only';\nimport './gone${from}';\n${component('App', '<view><div /><Only /></view>')}`,
      [`Only.android.${ext}`]: component('Only', '<text>a</text>'),
    };
    const { targets } = await bake(files, 'check');
    for (const target of ['web', 'ios']) {
      const lines: string[] = targets[target].diagnostics;
      for (const one of [tag, missing, /: error: .*Could not resolve '\.\/gone/])
        assert.equal(lines.filter((line) => one.test(line)).length, 1, `${one} in ${target}:\n${lines.join('\n')}`);
      assert.equal(lines.length, 3, lines.join('\n'));
    }
  });
});

// The error is in the first screen, which is compiled before the targets too. The web target ends at the other file, so
// only a native target says it, and without one it stands beside the target.
describe('octane: what a ref does not have, in the first screen', () => {
  const broken: Record<string, [text: string, error: RegExp]> = {
    'a tag that is not closed': [`export function Part() @{\n  ${UNCLOSED}\n}\n`, /Unclosed tag/],
    '`await` in a component': [
      'export function Part() @{\n  const a = await 1;\n  <text>{a}</text>\n}\n',
      /`await` is only/,
    ],
    'a statement after the tags': [
      'export function Part() @{\n  <text>a</text>\n  const late = 1;\n}\n',
      /must be at the top|Unexpected|malformed/,
    ],
    'a type that is missing': ['const a: = 1;\nexport function Part() @{\n  <text>{a}</text>\n}\n', /Unexpected token/],
  };
  test.each(Object.entries(broken))('and %s', async (_, [part, error]) => {
    const files = {
      'App.tsrx': `import { Part } from './Part.tsrx';
import { useRef } from 'octane';
export function App() @{
  const box = useRef(null);
  <view ref={box} onClick={() => { box.current?.closest('a'); }} />
}
`,
      'Part.tsrx': part,
    };
    const [alone, both] = await Promise.all([bake(files, 'check', 'web'), bake(files, 'check')]);
    const count = (lines: string[], one: RegExp) => lines.filter((line) => one.test(line)).length;
    const said = (report: any) => [
      ...report.diagnostics,
      ...Object.values<any>(report.targets).flatMap((t) => t.diagnostics),
    ];
    for (const report of [alone, both]) {
      assert.equal(count(said(report), /closest/), 1, said(report).join('\n'));
      for (const target of Object.values<any>(report.targets))
        assert.equal(count(target.diagnostics, error), 1, said(report).join('\n'));
    }
    assert.equal(count(both.targets.ios.diagnostics, /closest/), 1);
  });
});

// Octane's compiler stops at its first error, and some tags that are refused are an error for it too: `<style>` with an
// expression for the native one, the others for the web one.
describe('octane: a refused tag that its compiler refuses too', () => {
  const tags: Record<string, [body: string, tag: string]> = {
    'a <style> with an expression': ['<view><text>a</text><style>{text}</style></view>', 'style'],
    'the same in a condition': ['<view>@if (text) { <style>{text}</style> }</view>', 'style'],
    'the same in a shape': ['<svg viewBox="0 0 1 1"><style>{text}</style></svg>', 'style'],
    'the same, over some lines': ['<view>\n<style\n  title={text}\n>{text}\n</style>\n</view>', 'style'],
    'a void tag with content': ['<view><img>a</img></view>', 'img'],
    'a <textarea> with a tag in it': ['<view><textarea><text>a</text></textarea></view>', 'textarea'],
    'a <title> with a key': [
      '<view>{/* bake-allow aot-control-flow -- a test */}<title key={text}>a</title></view>',
      'title',
    ],
  };
  const app = (body: string, more = '') => ({
    'App.tsrx': `const text = 'a';\n${more}export function App() @{ ${body} }\n`,
  });
  /** What each target says of `files`, which has to be these errors in any order. */
  async function says(files: Record<string, string>, command: string, expected: RegExp[]) {
    const { targets, diagnostics } = await bake(files, command);
    assert.deepEqual(diagnostics, [], 'nothing is said again beside the targets');
    for (const target of ['web', 'ios']) {
      const lines: string[] = targets[target].diagnostics;
      for (const one of expected)
        assert.equal(lines.filter((line) => one.test(line)).length, 1, `${one} in ${target}:\n${lines.join('\n')}`);
      assert.equal(lines.length, expected.length, `${target}:\n${lines.join('\n')}`);
    }
  }
  const refusal = (tag: string) =>
    new RegExp(`^src/App\\.tsrx:\\d+:\\d+: error: <${tag}> (?:is not supported|requires)`);

  test.each(Object.entries(tags))('%s is said once', async (_, [body, tag]) => {
    await Promise.all(['check', 'build'].map((command) => says(app(body), command, [refusal(tag)])));
  });

  // In the same file, before and after the tag: what only the compiler finds, as the file can be parsed.
  const broken =
    'function Late() @{\n  <view>\n    {/* bake-allow aot-template-program -- a test */}\n    @for (const x of [1]; key x) {\n      break;\n    }\n  </view>\n}\n';
  const error = (line: number) => new RegExp(`error: .*\`break\` cannot leave .*App\\.tsrx:${line}:6\\b`);
  test.each(Object.entries(tags))('%s hides no other error of its file', async (_, [body, tag]) => {
    const before = app(body, broken);
    const after = { 'App.tsrx': app(body)['App.tsrx'] + broken };
    await Promise.all(
      [before, after].map((files) => {
        const line = files['App.tsrx'].split('\n').findIndex((text) => text.includes('break')) + 1;
        return says(files, 'check', [refusal(tag), error(line)]);
      }),
    );
  });

  test('nothing that was compiled without the tag is written', async () => {
    /** The files with the text of the app, without its source. */
    const written = async (body: string) => {
      const files = { 'App.tsrx': `const text = 'the text of the app';\nexport function App() @{ ${body} }\n` };
      const root = project(files);
      const { targets } = await bake(files, 'build', 'web,ios', root);
      const folders = readdirSync(root).filter((name) => name !== 'node_modules' && name !== 'src');
      const names = folders
        .flatMap((name) => readdirSync(join(root, name), { recursive: true, withFileTypes: true }))
        .filter((file) => file.isFile())
        .map((file) => join(file.parentPath, file.name));
      const ok = Object.values<any>(targets).map((target) => target.ok);
      return { ok, files: names.filter((name) => readFileSync(name).includes('the text of the app')) };
    };
    const [good, refused] = await Promise.all(
      ['<view><text>{text}</text></view>', '<view><style>{text}</style></view>'].map(written),
    );
    assert.deepEqual(good!.ok, [true, true]);
    assert.ok(good!.files.length >= 2, 'the text is in the files of both targets');
    assert.deepEqual(refused, { ok: [false, false], files: [] });
  });

  test('two of them in one line are two errors', async () => {
    await says(app('<view><style>{text}</style><style>{text}</style></view>'), 'check', [
      /^src\/App\.tsrx:2:32: error: <style>/,
      /^src\/App\.tsrx:2:53: error: <style>/,
    ]);
  });
});

test('two imports without a file for the platform in one line are two errors', async () => {
  const files = {
    'App.tsx': "import './OnlyA'; import './OnlyB';\nexport const App = () => <view />;\n",
    'OnlyA.android.tsx': 'export {};\n',
    'OnlyB.android.tsx': 'export {};\n',
  };
  const { targets } = await bake(files, 'check');
  for (const target of ['web', 'ios']) {
    const lines: string[] = targets[target].diagnostics;
    const names = lines.map((line) => /^src\/App\.tsx:1:1: error: `\.\/(\w+)` has no file for/.exec(line)?.[1]);
    assert.deepEqual(names, ['OnlyA', 'OnlyB'], lines.join('\n'));
  }
});

test('octane: a component that ui does not have hides no other error, and is not hidden', async () => {
  const other = /^src\/App\.tsrx:\d+:\d+: error: `List` is not in @bake-native\/octane\/ui yet/;
  const list = "import { List } from '@bake-native/octane/ui';\n";
  const apps: [files: Record<string, string>, errors: RegExp[]][] = [
    [
      {
        'App.tsrx': `${list}import { Nope } from './Part.tsrx';
export function App() @{ <view><List /><Nope /></view> }
`,
        'Part.tsrx': 'export const a = 1;\n',
      },
      [other, /: error: `<List>` is not in @bake-native\/octane\/ui yet/, /"Nope" is not exported by/],
    ],
    [{ 'App.tsrx': `${list}export function App() @{ <view><div /></view> }\n` }, [other, tag]],
    // The same name from another module.
    [
      {
        'App.tsrx': `${list}import { List as Other } from './Part.tsrx';
export function App() @{ <view><Other /></view> }
`,
        'Part.tsrx': 'export const a = 1;\n',
      },
      [other, /"List" is not exported by "src\/Part\.tsrx"/],
    ],
  ];
  await Promise.all(
    apps.map(async ([files, errors]) => {
      const { targets, diagnostics } = await bake(files, 'check');
      assert.deepEqual(diagnostics, []);
      for (const target of ['web', 'ios']) {
        const lines: string[] = targets[target].diagnostics;
        for (const one of errors)
          assert.equal(lines.filter((line) => one.test(line)).length, 1, `${one} in ${target}:\n${lines.join('\n')}`);
        assert.equal(lines.length, errors.length, lines.join('\n'));
      }
    }),
  );
});

test('an error of the bundler goes only when a finding that is reported says it', () => {
  const root = project({
    'App.tsx': "import './Only'; // bake-allow platform-file-missing: a test\nimport './Only';\n",
  });
  const at = (id: string, line: number) => ({ id, file: 'src/App.tsx', line, column: 1, message: id });
  const [tag, allowed, missing] = [
    at('element-div', 2),
    at('platform-file-missing', 1),
    at('platform-file-missing', 2),
  ];
  const [said, other] = [new Error('said'), new Error('other')];
  const given = (found: any[], ...errors: Error[]) => {
    const cause = errors.length > 1 ? Object.assign(new Error('all'), { errors }) : errors[0];
    const explains = ({ id }: any, error: Error) => id === 'platform-file-missing' && error === said;
    try {
      throwFindings(found, cause, explains, root, 'ios');
    } catch (error: any) {
      return error.errors.map((one: any) => one.message);
    }
  };
  assert.deepEqual(given([tag], other), ['element-div', 'other']);
  assert.deepEqual(given([tag, missing], said, other), ['element-div', 'platform-file-missing', 'other']);
  assert.deepEqual(given([missing], said), ['platform-file-missing']);
  // A comment allows this one, so nothing else says that the import has no file.
  assert.deepEqual(given([tag, allowed], said), ['element-div', 'said']);
  assert.equal(given([allowed], said), undefined);
});
