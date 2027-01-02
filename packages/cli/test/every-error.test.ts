// One run of `bake check` or `bake build` reports every refused tag of every file together with the CSS errors,
// each once and at its place.
//   pnpm exec vitest run packages/cli/test/every-error.test.ts
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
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
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseSync } from '@bake-native/compiler';
import { describe, onTestFinished, test } from 'vitest';
import { classUses } from '../src/build-checks.ts';
import { cssSources, webPlans } from '../src/build-css.ts';
import { appSources } from '../src/build-modules.ts';
import { directExclude } from '../src/build-plugins.ts';
import { buildNativeSources } from '../src/build-sources.ts';
import { preflight } from '../src/build.ts';
import { longFolder } from '../src/file-lookup.ts';
import { NATIVE_RENDERER } from '../src/toolchain.ts';

const repo = resolve(import.meta.dirname, '../../..');
const bake = join(repo, 'packages/cli/dist/bake.js');

// `shared.css` gets in through two files, and one line can have the same error twice.
const sheets = {
  'styles.css': `@import './shared.css';
.bad { display: table } .worse { display: table }
.a > view, text { color: red }
`,
  'more.css': `@import './nested.css';
.more { color: red }
`,
  'nested.css': `@import './shared.css';
`,
  'shared.css': `.shared { color: red }
.b > text { color: red }
`,
};
const inSheets = [
  'css-display-table src/styles.css:2:34',
  'css-display-table src/styles.css:2:8',
  'css-primitive-selector src/shared.css:2:6',
  'css-primitive-selector src/styles.css:3:12',
  'css-primitive-selector src/styles.css:3:6',
];

// A later check knows only the line where a tag starts.
const lines = `  <view>
    <input
      placeholder="a"
      type="range"
    />
    <input
      type="checkbox"
      placeholder="a"
    />
    <div
      id="a"
      onClick={() => {}}
    >
      <text>a</text>
    </div>
    <iframe
      title="a"
      src="https://a.b"
    />
    <circle
      r="4"
    />
    <typo
      id="b"
    />
  </view>`;
const inLines = [
  'element-div 11:5',
  'element-iframe 17:5',
  'element-input 5:7',
  'element-input 8:7',
  'element-svg-context 21:5',
  'element-unknown 24:5',
];

const apps = {
  react: {
    files: {
      'Lines.tsx': `export const Lines = () => (\n${lines}\n);\n`,
      'App.tsx': `import { createElement } from 'react';
import './styles.css';
import './more.css';
import { Second } from './Second';
import { Lines } from './Lines';
export function App() {
  return (
    <view>
      <div /><div />{createElement('div')}{createElement('div')}
      {/* bake-allow element-table: a comment does not allow a tag */}
      <table />
      <input type="checkbox" />
      {createElement(
        'view',
      )}
      <Second /><Lines />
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
      ...inLines.map((error) => error.replace(' ', ' src/Lines.tsx:')),
      'element-create src/App.tsx:13:8',
      'element-div src/App.tsx:9:14',
      'element-div src/App.tsx:9:36',
      'element-div src/App.tsx:9:58',
      'element-div src/App.tsx:9:7',
      'element-iframe src/Second.tsx:3:5',
      'element-input src/App.tsx:12:14',
      'element-table src/App.tsx:11:7',
      'element-unknown src/Second.tsx:3:15',
    ],
  },
  octane: {
    files: {
      'Lines.tsrx': `export function Lines() @{\n${lines}\n}\n`,
      'App.tsrx': `import { useRef } from 'octane';
import './styles.css';
import './more.css';
import { Second } from './Second.tsrx';
import { Lines } from './Lines.tsrx';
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
    <Second /><Lines />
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
      ...inLines.map((error) => error.replace(' ', ' src/Lines.tsrx:')),
      'css-primitive-selector src/App.tsrx:10:12',
      'element-div src/App.tsrx:12:12',
      'element-div src/App.tsrx:12:5',
      'element-iframe src/Second.tsrx:3:5',
      'element-input src/App.tsrx:14:12',
      // A `View` ref is the same on the web: the browser's own method is not in it.
      'element-ref-member src/App.tsrx:15:49',
      'element-table src/App.tsrx:13:5',
      'element-unknown src/Second.tsrx:3:15',
    ],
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

function project(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'bake-every-error-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, 'src', name), text);
  return root;
}

function run(root: string, command: string, targets: readonly string[], ...args: string[]) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [bake, command, '--root', root, '-t', targets.join(), '--json', ...args],
    { cwd: repo, encoding: 'utf8' },
  );
  assert.equal(status, 1, stderr + stdout);
  return stdout || stderr;
}

/** Runs `bake` beside others and gives what it printed. With `--json` that is stdout: cargo writes to stderr. */
const execute = (args: string[]) =>
  new Promise<string>((done, fail) =>
    execFile(process.execPath, [bake, ...args], { cwd: repo, timeout: 60_000 }, (_, stdout, stderr) => {
      if (!args.includes('--json')) return done(stdout + stderr);
      if (/\berror: /.test(stderr)) return fail(new Error(`an error beside the JSON: ${stderr}`));
      done(stdout);
    }),
  );

describe.each(Object.entries(apps))('%s', (_, { files, errors }) => {
  // Both take the same way, and `build` also writes files.
  test.each([
    ['check', ['web', 'ios', 'android', 'mac', 'windows']],
    ['build', ['web', 'android']],
  ] as const)(
    'bake %s reports every error once',
    (command, targets) => {
      const root = project({ ...files, ...sheets });
      // The first target was never built. The others were.
      for (const target of targets.slice(1)) {
        mkdirSync(join(root, 'dist', target), { recursive: true });
        writeFileSync(join(root, 'dist', target, 'earlier.txt'), '');
      }
      const { targets: results, diagnostics } = JSON.parse(run(root, command, targets));
      assert.deepEqual(diagnostics, [], 'no error is said again beside the targets');
      for (const target of targets) {
        const found = results[target].errors.map((e: any) => `${e.id} ${at(e)}`);
        const expected = [...inSheets, ...errors];
        assert.deepEqual(found.sort(), expected.sort(), `${target}: ${JSON.stringify(results[target])}`);
      }
      // React's build keeps the earlier bundle, and Octane's removes it. Neither leaves a part of the refused one.
      const left = readdirSync(join(root, 'dist'), { recursive: true, withFileTypes: true });
      const written = left.filter((entry) => entry.isFile() && entry.name !== 'earlier.txt');
      assert.deepEqual(written, [], 'a refused build writes nothing');
      if (command === 'check') assert.equal(left.filter((entry) => entry.isFile()).length, targets.length - 1);
    },
    120_000,
  );

  // `bake dev` shows one error at a time. Each kind of refusal stands alone in a file that has two.
  test('bake dev stops at the first error', async () => {
    const name = Object.keys(files)[0].replace('Lines', 'App');
    const component = (body: string) =>
      name === 'App.tsx' ? `export const App = () => ${body};\n` : `export function App() @{ ${body} }\n`;
    const two = {
      tags: { [name]: component('<view><div /><table /></view>') },
      selectors: {
        [name]: `import './two.css';\n${component('<view />')}`,
        'two.css': '.a > view { color: red }\n.a > text { color: red }\n',
      },
    };
    await Promise.all(
      Object.entries(two).map(async ([kind, files]) => {
        const first = kind === 'tags' ? /element-div/ : /two\.css:1:6/;
        // As the CLI does, for the build below that has no CLI.
        const root = longFolder(project(files));
        const out = await execute(['dev', '--root', root, '-t', 'web', '--json', '--once', '--port', '0']);
        const round = out
          .split('\n')
          .filter((line) => line.startsWith('{'))
          .map((line) => JSON.parse(line))
          .find((event) => event.event === 'build');
        assert.equal(round?.ok, false, out);
        assert.equal(round.targets.web.diagnostics.length, 1, out);
        assert.deepEqual(round.diagnostics, [], 'the error is not said again beside the target');
        assert.match(round.targets.web.diagnostics[0], first);
        const printed = await execute(['dev', '--root', root, '-t', 'web', '--once', '--port', '0']);
        assert.equal(printed.match(/\berror: /g)?.length, 1, printed);

        const opts = {
          command: 'dev',
          root,
          targets: ['ios'],
          hermesc: null,
          hermescFlags: '-O0',
          aotCheck: true,
          bake: false,
          viewport: '393x852',
          json: true,
          locales: [],
          styles: [],
          out: join(root, '.bake/dev'),
        };
        const pre = await preflight(opts);
        const build = (hmr?: object) =>
          buildNativeSources({ ...opts, ...pre.opts, hmr }, pre.gen, 'ios', pre.tools).then(
            () => [],
            (error) => error.errors ?? [error],
          );
        const [found, ...more] = await build({});
        assert.deepEqual(more, []);
        // A bundler counts columns from 0.
        const { file, line, column } = found.loc;
        assert.match(`${found.message} ${file}:${line}:${column + 1}`, first);
        assert.equal((await build()).length, 2, 'the same file has two errors in a whole build');
      }),
    );
  }, 120_000);
});

test('a missing font has its shortest name in the project', () => {
  const root = project({ 'App.tsx': "import './a.css';\nexport const App = () => <view />;\n" });
  const font = (url: string) => `@font-face { font-family: A; src: url('${url}') }\n`;
  writeFileSync(join(root, 'src/a.css'), font(`../../${basename(root)}/src/a.ttf`) + font('../b.ttf'));
  const { errors } = JSON.parse(run(root, 'check', ['ios'])).targets.ios;
  assert.deepEqual(
    errors.map((e: any) => /` \(([^)]*)\) does not exist/.exec(e.message)?.[1]),
    ['src/a.ttf', 'b.ttf'],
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
    const results = JSON.parse(run(project(files), 'check', targets)).targets;
    for (const target of targets)
      assert.deepEqual(results[target].errors.map(at).sort(), [...expected].sort(), JSON.stringify(results[target]));
  },
  120_000,
);

// The bundler names a file by its real path, and an app can be opened through a link: on macOS the folder for
// temporary files is one.
describe('an app that is opened through a link', () => {
  const linked = (files: Record<string, string>) => {
    const root = project(files);
    const link = `${root}-link`;
    symlinkSync(root, link, 'junction');
    onTestFinished(() => rmSync(link, { recursive: true, force: true }));
    return { link, real: (file: string) => join(realpathSync.native(root), file) };
  };

  /** The path with short names, or the same path on a drive that has none. */
  const shortName = (path: string) =>
    spawnSync('cmd', ['/d', '/c', `for %I in ("${path}") do @echo %~sI`], {
      encoding: 'utf8',
      windowsVerbatimArguments: true,
    }).stdout.trim();

  test.each([
    [
      'react',
      'App.tsx',
      `globalThis.__bn?.stylesheet('');
export const App = () => (
  <view className="a">
    <text style={{ filter: 'blur(1px)' }}>a</text><div />
  </view>
);
`,
      ['css-filter-function src/App.tsx:5:18', 'element-div src/App.tsx:5:51'],
    ],
    [
      'octane',
      'App.tsrx',
      `globalThis.__bn?.stylesheet('');
export function App() @{
  <>
    <style>.b { float: left } .b > view { color: red }</style>
    <view class="a b"><text>a</text><div /></view>
  </>
}
`,
      ['css-primitive-selector src/App.tsrx:5:36', 'css-property src/App.tsrx:5:17', 'element-div src/App.tsrx:6:37'],
    ],
  ])(
    '%s: each error names the file of the app',
    (_, name, app, errors) => {
      const { link, real } = linked({
        [name]: `import './styles.css';\n${app}`,
        'styles.css': `@font-face { font-family: Gone; src: url('./gone.ttf') }
.a { display: table }
.a > view { color: red }
`,
      });
      const both = ['css-display-table src/styles.css:2:6', 'css-primitive-selector src/styles.css:3:6', ...errors];
      const native = [`css-font-face-missing src/styles.css:1:38`, `css-runtime-stylesheet src/${name}:2:18`];
      const found = ({ errors }: any) => errors.map((e: any) => `${e.id} ${at(e)}`).sort();
      // Windows takes `c:` and `C:` as the same drive.
      const drive = (c: string) => (c < 'a' ? c.toLowerCase() : c.toUpperCase());
      const checks = [() => run(link, 'check', ['web', 'ios'])];
      if (process.platform === 'win32') {
        checks.push(() => run(link.replace(/^./, drive), 'check', ['web', 'ios']));
        const short = shortName(real(''));
        if (short.includes('~')) {
          const args = [bake, 'check', '-t', 'web,ios', '--json'];
          checks.push(() => run(short, 'check', ['web', 'ios']));
          checks.push(() => spawnSync(process.execPath, args, { cwd: short, encoding: 'utf8' }).stdout);
        } else console.log(`no short names on the drive of ${real('')}`);
      }
      for (const check of checks) {
        const { web, ios } = JSON.parse(check()).targets;
        assert.deepEqual(found(web), both.sort());
        assert.deepEqual(found(ios), [...both, ...native].sort());
        const gone = ios.errors.find((e: any) => e.id === 'css-font-face-missing');
        assert.match(gone.message, /`\.\/gone\.ttf` \(src\/gone\.ttf\)/);
      }
    },
    120_000,
  );

  test('what looks for the files of the app finds them', () => {
    const { link: given, real } = linked({
      'App.tsrx': `export function App() @{ <view class="p-1" style={{ top: 1 }} /> }\n`,
    });
    const link = longFolder(given);
    const app = real('src/App.tsrx');
    assert.deepEqual(classUses([{ moduleIds: [app, real('node_modules/a/b.js')] }], link)('p-1'), {
      file: 'src/App.tsrx',
      line: 1,
      column: 39,
    });
    const sources = [relative(join(link, 'dist'), app), relative(join(link, 'dist'), bake)];
    assert.deepEqual(appSources([{ map: { sources } }], link), [app]);
    const [exclude] = directExclude(link, { exclude: ['src/*.tsrx'] });
    assert.ok(exclude.transform(readFileSync(app, 'utf8'), app));
  });
});

test('octane: a <style> with the text of another one has its own errors', () => {
  const text = `.a {
        color: red;
        «float: left;
      }`;
  const spaced = '.a { color: red; «float: left; }';
  const style = (...css: string[]) => css.map((each) => `<style>${each}</style>`).join('\n    ');
  const component = (name: string, styles: string, inner = '') => `export function ${name}() @{
  <>
    ${styles}
    <view class="a">${inner}</view>
  </>
}
`;
  const marked: Record<string, string> = {
    'Two.tsrx': component('One', style(text)) + component('Two', style(text), '<One />'),
    'Three.tsrx':
      component('One', style(text)) +
      component('Two', style(spaced)) +
      component('Three', style(text), '<One /><Two />'),
    'After.tsrx':
      component('One', style('.a { color: red }', text)) +
      component('After', style('.b { color: red }', text), '<One />'),
    // The outer scope has one more `<style>`, after the scope in it.
    'Nested.tsrx': component('Nested', style(text), style(text) + '<text class="a">a</text>').replace(
      '  </>',
      `    ${style(spaced)}\n  </>`,
    ),
  };
  marked['App.tsrx'] = `import { Two } from './Two.tsrx';
import { Three } from './Three.tsrx';
import { After } from './After.tsrx';
import { Nested } from './Nested.tsrx';
export function App() @{
  <view><Two /><Three /><After /><Nested /></view>
}
`;
  const expected = Object.entries(marked).flatMap(([name, source]) =>
    source
      .split('\n')
      .flatMap((line, i) => (line.includes('«') ? [`src/${name}:${i + 1}:${line.indexOf('«') + 1}`] : [])),
  );
  assert.equal(expected.length, 10);
  const files = Object.fromEntries(Object.entries(marked).map(([name, source]) => [name, source.replaceAll('«', '')]));
  const { web, ios } = JSON.parse(run(project(files), 'check', ['web', 'ios'])).targets;
  for (const target of [web, ios])
    assert.deepEqual(target.errors.map(at).sort(), [...expected].sort(), JSON.stringify(target));
}, 120_000);

test('octane: a comment that allows a rule in one <style> allows it in no other with the same text', () => {
  const component = (name: string, comment: string, inner = '') => `export function ${name}() @{
  <>
    ${comment}
    <style>.a { float: left; }</style>
    <view class="a">${inner}</view>
  </>
}
`;
  const allow = '{/* bake-allow css-property -- not drawn */}';
  const found = (one: string, two: string) => {
    const root = project({ 'App.tsrx': component('In', one) + component('App', two, '<In />') });
    const { web, ios } = JSON.parse(run(root, 'check', ['web', 'ios'])).targets;
    assert.deepEqual(web.errors.map(at), ios.errors.map(at));
    return web.errors.map(at).sort();
  };
  const [first, second] = ['src/App.tsrx:4:17', 'src/App.tsrx:11:17'];
  assert.deepEqual(found('', ''), [second, first]);
  assert.deepEqual(found(allow, ''), [second]);
  assert.deepEqual(found('', allow), [first]);
}, 120_000);

// The compiler leaves out what no element uses, and says so in the sheet. Only then the web check compiles again.
// What is printed, and what stands beside the targets in the JSON: the file of the first screen is compiled once more.
describe.each(['react', 'octane'] as const)('%s: each error is printed once for a target', (renderer) => {
  const react = renderer === 'react';
  const ext = react ? 'tsx' : 'tsrx';
  const component = (name: string, body: string) =>
    react ? `export const ${name} = () => ${body};\n` : `export function ${name}() @{ ${body} }\n`;
  const name = react ? 'className' : 'class';
  const shapes: Record<string, [files: Record<string, string>, errors: number]> = {
    'three tags': [{ App: component('App', '<view><div /><div /><table /></view>') }, 3],
    'two files': [
      {
        App: `import { Second } from './Second';\n${component('App', '<view><div /><Second /></view>')}`,
        Second: component('Second', '<view><div /></view>'),
      },
      2,
    ],
    'input type': [{ App: component('App', '<view><input type="checkbox" /></view>') }, 1],
    ...(!react && {
      // Octane alone refuses the reads and writes of a ref in the same step as its tags.
      refs: [
        {
          App: `import { useRef } from 'octane';\nexport function App() @{\n  const box = useRef(null);\n  <view ref={box} onClick={() => { box.current?.scrollTo(0); box.current?.closest('a'); }} />\n}\n`,
        },
        2,
      ],
      'a tag without its end': [{ App: component('App', '<view>') }, 1],
    }),
    css: [
      { App: `import './a.css';\n${component('App', `<view ${name}="a" />`)}`, 'a.css': '.a { float: left }\n' },
      1,
    ],
    '<style>': react
      ? // React has no scoped one.
        [{ App: component('App', `<view style={{ color: 'red', filter: 'blur(3px)' }} />`) }, 1]
      : [{ App: component('App', '<><style>.a { float: left }</style><view class="a" /></>') }, 1],
  };
  test.each(Object.entries(shapes))(
    '%s',
    async (_, [files, errors]) => {
      const named = Object.entries(files).map(([file, text]) => [
        file.includes('.') ? file : `${file}.${ext}`,
        react ? text : text.replace("'./Second'", "'./Second.tsrx'"),
      ]);
      await Promise.all(
        ['check', 'build'].map(async (command) => {
          const root = project(Object.fromEntries(named));
          const args = [command, '--root', root, '-t', 'web,ios'];
          const [json, printed] = [await execute([...args, '--json']), await execute(args)];
          const report = JSON.parse(json);
          assert.deepEqual(report.diagnostics, [], command);
          for (const target of ['web', 'ios']) assert.equal(report.targets[target].diagnostics.length, errors, json);
          const lines = printed.split('\n').filter((line) => /\berror: /.test(line));
          assert.equal(lines.length, 2 * errors, `${command}: ${printed}`);
          for (const line of lines) assert.match(line, /\b[\w.]+\.(?:tsrx|tsx|css):\d+:\d+: error: /);
        }),
      );
    },
    120_000,
  );
});

test('octane: an error of the first screen that no target says stays', () => {
  const root = project({ 'App.tsrx': 'export function App() @{ <view><div /></view> }\n' });
  // The web target stops at this file before it compiles the app.
  mkdirSync(join(root, 'public'));
  writeFileSync(join(root, 'public/index.html'), '');
  const report = JSON.parse(run(root, 'check', ['web']));
  assert.deepEqual(
    report.targets.web.errors.map((e: any) => e.id),
    ['public-file-conflict'],
  );
  assert.equal(report.diagnostics.length, 1);
  assert.match(report.diagnostics[0], /^src\/App\.tsrx:1:32: error: <div> is not supported/);
});

describe('octane: a file is compiled twice only for a rule that no element uses', () => {
  const octane = createRequire(join(repo, 'packages/octane/package.json'));
  const unused: [name: string, blocks: string[], compiled: number][] = [
    ['every rule is used', ['.a { float: left; } .b { clear: both; }'], 1],
    ['no rule', [' '], 1],
    ['one of two rules', ['.a { color: red; } .zz { float: left; }'], 2],
    ['inside @media', ['@media (min-width: 1px) { .zz { float: left; } .a { clear: both; } }'], 2],
    ['inside @supports', ['@supports (color: red) { .zz { float: left; } }'], 2],
    ['one of two selectors', ['.a, .zz { float: left; }'], 2],
    ['every rule, with a comment in it', ['.y, .zz { /* c */ float: left; }'], 2],
    ['one of two blocks', ['.a { clear: both; }', '.zz { float: left; }'], 2],
    ['nested in a used rule', ['.a { .zz { float: left; } }'], 2],
    ['nested in @media in a used rule', ['.a { @media (min-width: 1px) { .zz { float: left; } } }'], 2],
    ['a class that no element has, in :not()', ['.a:not(.zz) { float: left; }'], 1],
    ['the same in a list and nested', ['.a { &:not(.zz, .b):active { float: left; } }'], 1],
    ['an empty rule', ['.a { } .b { float: left; }'], 2],
    ['a comment of the app with the same words', ['/* (unused) a */ .a { float: left; }'], 2],
  ];
  test.each(unused)('%s', async (_, blocks, compiled) => {
    const { compile } = await import(pathToFileURL(octane.resolve('octane/compiler')).href);
    const { lowerViews } = await import(pathToFileURL(join(repo, 'packages/octane/dist/compiler.js')).href);
    const source = `import { View } from '@bake-native/octane';
export function App() @{
  <>
    <View class="a"><view class="b" /></View>
    ${blocks.map((css) => `<style>${css}</style>`).join('\n    ')}
  </>
}
`;
    let count = 0;
    const plan = (ignoreStyles: boolean) => {
      count++;
      const { code } = lowerViews(source, '/App.tsrx', 'native', false, { refuse() {}, ignoreStyles });
      const options = { mode: 'client', hmr: false, renderer: { id: 'native', ...NATIVE_RENDERER } };
      return { program: parseSync('App.ts', compile(code, '/App.tsrx', options).code).program };
    };
    const sheets = ({ program }: { program: any }) => {
      const styles = cssSources('/', [], true);
      styles.collectScoped(program, '/App.tsrx', source);
      return styles.sources;
    };
    const plans = webPlans(plan);
    assert.equal(count, compiled);
    // The same CSS and places as when each file is compiled twice. Only the scope class inside a `:not()` can be absent.
    const written = (plan: { program: any }) =>
      sheets(plan).map((sheet) => ({ ...sheet, css: sheet.css.replace(/:where\(\.tsrx-\w+\)|\.tsrx-\w+/g, '') }));
    assert.deepEqual(written(plans.sheets), written(plan(false)));
  });
});

test('octane: a rule that no element uses is refused', () => {
  const component = (name: string, body: string) => `export function ${name}() @{
  <>
    ${body}
    <style>.zz { float: left; }</style>
  </>
}
`;
  const files = {
    'Lower.tsrx': component('Lower', '<view class="a" />'),
    'Upper.tsrx': `import { View } from '@bake-native/octane';\n${component('Upper', '<View class="a" />')}`,
    'App.tsrx': `import { Lower } from './Lower.tsrx';
import { Upper } from './Upper.tsrx';
${component('In', '<view class="a" />')}${component('App', '<view><Lower /><Upper /><In /></view>')}`,
  };
  const { web, ios } = JSON.parse(run(project(files), 'check', ['web', 'ios'])).targets;
  const expected = ['src/App.tsrx:12:18', 'src/App.tsrx:6:18', 'src/Lower.tsrx:4:18', 'src/Upper.tsrx:5:18'];
  for (const target of [web, ios]) assert.deepEqual(target.errors.map(at).sort(), expected, JSON.stringify(target));
}, 120_000);

// On the web only the analysis with the native plans knows what a ref has. It also sees each refused tag again.
test('octane: what a ref does not have is refused on the web too, each once', () => {
  const files = {
    'App.tsrx': `import { Text, TextInput, View } from '@bake-native/octane';
import { useRef } from 'octane';
import { Plain } from './Plain.tsrx';
export function App() @{
  const box = useRef(null);
  const field = useRef(null);
  const read = () => {
    box.current.scrollTop = 0; console.log(box.current.offsetTop, box.current.offsetTop);
    field.current.scrollTop = 3;
    field.current.addEventListener('wheelish', read);
  };
  <>
    <style>/* (note) */ .a { color: red; } .zz { float: left; }</style>
    <View ref={box} class="a" onClick={read}><Text>x</Text></View>
    <TextInput ref={field} />
    <input type="range" /><div>y</div><Plain />
  </>
}
`,
    'Plain.tsrx': `import { View } from '@bake-native/octane';
export function Plain() @{ <View ref={(el) => { el.scrollTop = 1; }} /> }
`,
    // No module of the app imports it.
    'Unused.tsrx': `import { View } from '@bake-native/octane';
export function Unused() @{ <View ref={(el) => { el.scrollTop = 1; }} /> }
`,
  };
  const { web, ios } = JSON.parse(run(project(files), 'check', ['web', 'ios'])).targets;
  const expected = [
    'css-property App.tsrx:13:50',
    'element-div App.tsrx:16:27',
    'element-input App.tsrx:16:12',
    'element-ref-event App.tsrx:10:36',
    'element-ref-member App.tsrx:8:17',
    'element-ref-member App.tsrx:8:56',
    'element-ref-member App.tsrx:8:79',
    'element-ref-member Plain.tsrx:2:52',
    'element-scroll-write App.tsrx:9:19',
  ];
  for (const target of [web, ios])
    assert.deepEqual(target.errors.map((e: any) => `${e.id} ${at(e).replace('src/', '')}`).sort(), expected);
}, 120_000);

// In a file with a `<style>`, Octane keeps `View` and `Text` as components. The check of the web reads them as elements.
test('octane: a <style> changes no inline style error on the web', () => {
  const app = (style: string) => `import { Image, Platform, Pressable, Text, View } from '@bake-native/octane';
const shared = { filter: 'blur(1px)' };
function Own({ style }) @{ <text>{style.filter}</text> }
export function App() @{
  <>
    ${style}
    <view style={{ filter: 'blur(1px)' }} />
    <View style={{ filter: 'blur(1px)' }}>
      <text style={{ filter: 'blur(1px)' }}>a</text><text style={{ filter: 'blur(1px)' }}>a</text>
      <Text style={{ filter: 'blur(1px)' }}>a</Text>
    </View>
    <View style={{ width: 9, opacity: 0.5 }} />
    <View style={shared} />
    <View style={Platform.OS === 'web' ? { filter: 'blur(1px)' } : {}} />
    <Pressable style={{ filter: Platform.OS === 'web' ? 'blur(1px)' : undefined }} />
    <Image source={{ uri: 'https://a.b/c.png' }} style={{ filter: 'blur(1px)' }} />
    <Own style={{ filter: 'blur(1px)' }} />
  </>
}
`;
  const found = (style: string) =>
    JSON.parse(run(project({ 'App.tsrx': app(style) }), 'check', ['web']))
      .targets.web.errors.map((e: any) => `${e.id} ${e.file}:${e.line}`)
      .sort();
  const errors = [10, 7, 8, 9, 9].map((line) => `css-filter-function src/App.tsrx:${line}`);
  assert.deepEqual(found('<text>a</text>'), errors);
  assert.deepEqual(found('<style>.a { color: red }</style>'), errors);
}, 120_000);

// Native drops what only the web shows, so the targets differ. The file passes when a comment allows the style.
test('octane: an inline style for the web alone is refused with and without a <style>, unless a comment allows it', async () => {
  const allow = '{/* bake-allow css-filter-function */}';
  const app = (style: string, comment: string) => `import { View } from '@bake-native/octane';
export function App() @{
  <>
    ${comment}
    @if (import.meta.env.BAKE_TARGET === 'web') { <view style={{ filter: 'blur(1px)' }} /> }
    ${comment}
    <view style={{ filter: import.meta.env.BAKE_TARGET === 'web' ? 'blur(1px)' : undefined }} />
    <View class="a" />
    ${style}
  </>
}
`;
  const found = async (style: string, comment: string) => {
    const root = project({ 'App.tsrx': app(style, comment) });
    const { web, ios } = JSON.parse(await execute(['check', '--root', root, '-t', 'web,ios', '--json'])).targets;
    assert.ok(ios.ok);
    return web.ok ? 'passes' : web.errors.map((e: any) => `${e.id} ${e.file}:${e.line}`);
  };
  const errors = [5, 7].map((line) => `css-filter-function src/App.tsrx:${line}`);
  const [without, scoped] = ['<text>a</text>', '<style>.a { color: red }</style>'];
  assert.deepEqual(await Promise.all([found(without, ''), found(scoped, '')]), [errors, errors]);
  assert.deepEqual(await Promise.all([found(without, allow), found(scoped, allow)]), ['passes', 'passes']);
}, 120_000);
