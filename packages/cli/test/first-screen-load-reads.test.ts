// A value of the build machine (its clock, random numbers, time zone and language) that a module reads
// while it loads must never reach frame.baked, with either renderer, from the app or from a package
// (#713). One that is read and not shown must not stop the build (#701): many packages read the clock.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, test } from 'vitest';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const APPS = {
  react: {
    file: 'src/App.tsx',
    app: (head: string, value: string) =>
      `${head}\nexport function App() {\n  return <bake-text>{String(${value})}</bake-text>;\n}\n`,
  },
  octane: {
    file: 'src/App.tsrx',
    app: (head: string, value: string) => `${head}\nexport function App() @{\n  <text>{String(${value})}</text>\n}\n`,
  },
};

const READS = { 'Date.now()': 'Date.now()', 'new Date()': 'new Date().getTime()', 'Math.random()': 'Math.random()' };

// Removed at the end: `onTestFinished` does not know its test after an `await` in a concurrent one.
const roots: string[] = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** Builds an app of `files` for mac; `node_modules` holds the repository's packages and the app's own. */
async function build(files: Record<string, string>, { command = 'build', target = 'mac', tz = 'UTC' } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bake-load-reads-'));
  roots.push(root);
  mkdirSync(join(root, 'node_modules'));
  for (const name of readdirSync(join(repo, 'node_modules')))
    symlinkSync(join(repo, 'node_modules', name), join(root, 'node_modules', name), 'junction');
  for (const name of ['dayjs', 'lodash', 'react-intl'])
    symlinkSync(join(repo, 'packages/cli/node_modules', name), join(root, 'node_modules', name), 'junction');
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const args = [join(repo, 'packages/cli/dist/bake.js'), command, '--root', root, '--target', target, '--json'];
  const stdout = await new Promise<string>((done) =>
    execFile(process.execPath, args, { cwd: repo, env: { ...process.env, TZ: tz }, maxBuffer: 1e8 }, (_, out) =>
      done(out),
    ),
  );
  if (!stdout.startsWith('{')) throw new Error(`no report: ${stdout}`);
  const report = JSON.parse(stdout).targets[target];
  const frame = join(root, 'dist', target, 'frame.baked');
  return {
    ok: report.ok,
    reads: (report.errors ?? [])
      .filter((e: any) => e.id === 'first-screen-read')
      .map((e: any) => [e.file, e.line, e.message.split('\n')[0]]),
    baked: existsSync(frame),
    frame: existsSync(frame) ? readFileSync(frame) : Buffer.alloc(0),
    messages: (report.errors ?? []).map((e: any) => e.message).join('\n'),
    text: JSON.stringify(report.errors ?? report.diagnostics),
  };
}

describe.concurrent.each(['react', 'octane'] as const)('%s', (renderer) => {
  const { file, app } = APPS[renderer];
  for (const [name, code] of Object.entries(READS)) {
    test(`${name} at the top level of the app is an error at its line`, async () => {
      const r = await build({ [file]: app(`const value = ${code};`, 'value') });
      assert.deepEqual(r.reads, [[file, 1, `the first render reads ${name}`]], r.text);
      assert.equal(r.baked, false);
    }, 60_000);

    test(`${name} at the top level of a package is an error at the package's line`, async () => {
      const r = await build({
        [file]: app("import { value } from 'load-reader';", 'value'),
        'node_modules/load-reader/package.json':
          '{"name":"load-reader","version":"1.0.0","type":"module","main":"index.js"}',
        'node_modules/load-reader/index.js': `// A package.\nexport const value = ${code};\n`,
      });
      assert.deepEqual(r.reads, [['node_modules/load-reader/index.js', 2, `the first render reads ${name}`]], r.text);
      assert.equal(r.baked, false);
    }, 60_000);
  }

  test(`a CommonJS package that reads while it loads is named, not the app's import`, async () => {
    const r = await build({
      [file]: app("import reader from 'load-reader';", 'reader.value'),
      'node_modules/load-reader/package.json': '{"name":"load-reader","version":"1.0.0","main":"index.js"}',
      'node_modules/load-reader/index.js': `// A package.\nexports.value = Date.now();\n`,
    });
    assert.deepEqual(r.reads, [['node_modules/load-reader/index.js', 2, 'the first render reads Date.now()']], r.text);
    assert.equal(r.baked, false);
  }, 60_000);

  test(`a module that only defines a reader still bakes`, async () => {
    const r = await build({
      [file]: app('export const read = () => Date.now() + Math.random();\nconst value = 1;', 'value'),
    });
    assert.deepEqual(r.reads, [], r.text);
    assert.equal(r.baked, true, r.text);
  }, 60_000);

  const values = [
    ['Date.now()', 'Date.now()'],
    ['performance.now()', 'performance.now()'],
    ['Math.random()', 'Math.random()'],
    ['crypto.randomUUID()', 'crypto.randomUUID()'],
    ['crypto.getRandomValues()', 'crypto.getRandomValues(new Uint8Array(4))[0]'],
    ['Date.prototype.getHours()', 'new Date(0).getHours()'],
    ['Date.prototype.toString()', 'new Date(0).toString()'],
    ['Intl.DateTimeFormat', 'new Intl.DateTimeFormat().resolvedOptions().timeZone'],
    ['Number.prototype.toLocaleString()', '(1234.5).toLocaleString()'],
    ['String.prototype.localeCompare()', "'a'.localeCompare('B')"],
  ];
  const head = (list: string[][]) => list.map(([, code], i) => `const v${i} = ${code};`).join('\n');

  test('values read at the top level and not shown do not stop the build', async () => {
    const shown = values.map((_, i) => `typeof v${i}`).join(' + ');
    const r = await build({ [file]: app(head(values), shown) });
    assert.deepEqual([r.reads, r.baked], [[], true], r.text);
  }, 60_000);

  test('each value read at the top level and shown is an error at its line, and only those', async () => {
    const [even, odd] = await Promise.all(
      [0, 1].map(async (half) => {
        const shown = values.map((_, i) => (i % 2 === half ? `v${i}` : `typeof v${i}`)).join(` + ' ' + `);
        const r = await build({ [file]: app(head(values), shown) });
        const expected = values
          .map(([name], i) => [file, i + 1, `the first render reads ${name}`])
          .filter((_, i) => i % 2 === half);
        assert.deepEqual(r.reads, expected, r.text);
        return r.baked;
      }),
    );
    assert.deepEqual([even, odd], [false, false]);
  }, 60_000);

  // Conditions with the same answer at both ends: a weekend, a season, one of three test groups.
  test.each([
    ['new Date()', '[0, 6].includes(new Date().getUTCDay())'],
    ['new Date()', '[5, 6, 7].includes(new Date().getUTCMonth())'],
    ['Math.random()', 'Math.floor(Math.random() * 3) === 1'],
  ])(
    '%s at the top level is refused when the screen shows a condition of it: %s',
    async (name, code) => {
      const r = await build({ [file]: app(`const value = ${code};`, 'value') });
      assert.deepEqual(r.reads, [[file, 1, `the first render reads ${name}`]], r.text);
    },
    60_000,
  );

  test.each([
    ['Intl.NumberFormat', 'new Intl.NumberFormat().format(5)'],
    ['Number.prototype.toLocaleString()', '(5).toLocaleString()'],
  ])(
    '%s in a render is refused, also when it is not shown',
    async (name, code) => {
      const r = await build({ [file]: app('', `typeof ${code}`) });
      assert.deepEqual(
        r.reads.map((e: any) => e[2]),
        [`the first render reads ${name}`],
        r.text,
      );
      assert.match(r.messages, /in an effect/);
    },
    60_000,
  );

  // The build machine's text rules can differ from the device's: another Unicode version, or the platform's own.
  test('Intl.Segmenter: a stop in a render, compared while a module loads', async () => {
    const config = { 'bake.config.ts': `export default { targets: ['mac'], locales: ['ko'] };\n` };
    const parts = `[...new Intl.Segmenter('ko', { granularity: 'word' }).segment('한국 어')].length`;
    // `check`: a build needs the FormatJS package, which is not on npm yet.
    const check = { command: 'check' };
    const [render, hidden, shown] = await Promise.all([
      build({ ...config, [file]: app('', `typeof ${parts}`) }, check),
      build({ ...config, [file]: app(`const value = ${parts};`, 'typeof value') }, check),
      build({ ...config, [file]: app(`const value = ${parts};`, 'value') }, check),
    ]);
    assert.deepEqual(
      render.reads.map((e: any) => e[2]),
      ['the first render reads Intl.Segmenter [ko]'],
      render.text,
    );
    assert.match(render.messages, /in an effect/);
    assert.deepEqual([hidden.reads, hidden.ok], [[], true], hidden.text);
    assert.deepEqual(shown.reads, [[file, 1, 'the first render reads Intl.Segmenter [ko]']], shown.text);
  }, 60_000);

  test('local time of a fixed date in a render: refused when shown, not when hidden', async () => {
    const [hidden, shown] = await Promise.all([
      build({ [file]: app('', 'typeof new Date(0).getHours()') }),
      build({ [file]: app('', 'new Date(0).getHours()') }),
    ]);
    assert.deepEqual([hidden.reads, hidden.baked], [[], true], hidden.text);
    assert.deepEqual(
      shown.reads.map((e: any) => e[2]),
      ['the first render reads Date.prototype.getHours()'],
      shown.text,
    );
  }, 60_000);

  // 1 January, 00:20 UTC: another year, day, hour and minute west of it.
  test('a year, day, hour or minutes in local time are each refused when shown, with the way out', async () => {
    const parts = ['getFullYear', 'getDate', 'getHours', 'getMinutes'];
    const lines = parts.map((part, i) => `const v${i} = new Date(1767226800000).${part}();`).join('\n');
    const r = await build({ [file]: app(lines, parts.map((_, i) => `v${i}`).join(` + ' ' + `)) });
    const expected = parts.map((part, i) => [file, i + 1, `the first render reads Date.prototype.${part}()`]);
    assert.deepEqual(r.reads, expected, r.text);
    assert.match(r.messages, /show it from an effect, after the first screen, or format it in UTC by hand/);
  }, 60_000);

  test('the time zone of the build machine never changes the prepared screen', async () => {
    const [seoul, newYork] = await Promise.all(
      ['Asia/Seoul', 'America/New_York'].map((tz) =>
        build(
          {
            [file]: app(
              'const at = new Date(1760000000000);\nconst day = typeof at.getDate();',
              'at.toISOString() + day',
            ),
          },
          { tz },
        ),
      ),
    );
    assert.equal(seoul.baked, true, seoul.text);
    assert.match(seoul.frame.toString('utf8'), /2025-10-09T08:53:20\.000Znumber/);
    assert.deepEqual(seoul.frame, newYork.frame);
  }, 60_000);

  test('an app stopped by a package builds when it loads the package in an effect, as the error says', async () => {
    const pack = {
      'node_modules/load-reader/package.json':
        '{"name":"load-reader","version":"1.0.0","type":"module","main":"index.js"}',
      'node_modules/load-reader/index.js': 'export const value = Date.now();\n',
    };
    const stopped = await build({ ...pack, [file]: app("import { value } from 'load-reader';", 'value') });
    assert.match(stopped.messages, new RegExp(`the package load-reader loads.*\\(${file} -> load-reader\\)`));
    assert.match(stopped.messages, /useEffect\(\(\) => \{ import\('load-reader'\)/);
    const hooks = `import { useEffect, useState } from '${renderer}';`;
    const body = `const [v, set] = useState('-');\n  useEffect(() => { import('load-reader').then((m) => set(String(m.value))); }, []);`;
    const later = await build({
      ...pack,
      [file]:
        renderer === 'react'
          ? `${hooks}\nexport function App() {\n  ${body}\n  return <bake-text>{v}</bake-text>;\n}\n`
          : `${hooks}\nexport function App() @{\n  ${body}\n  <text>{v as string}</text>\n}\n`,
    });
    assert.deepEqual([later.reads, later.baked], [[], true], later.text);
  }, 60_000);

  test('the real dayjs and lodash build, with what they return for fixed input on the first screen', async () => {
    const r = await build({
      [file]: app(
        "import dayjs from 'dayjs';\nimport _ from 'lodash';",
        "dayjs('2026-01-05T20:00:00Z').toISOString() + _.kebabCase('Hello World')",
      ),
    });
    assert.deepEqual([r.reads, r.baked], [[], true], r.text);
    assert.match(r.frame.toString('utf8'), /2026-01-05T20:00:00\.000Zhello-world/);
  }, 60_000);

  test('the real dayjs: the time of now is refused', async () => {
    const r = await build({ [file]: app("import dayjs from 'dayjs';\nconst now = dayjs().year();", 'now') });
    assert.deepEqual(r.reads, [[file, 2, 'the first render reads new Date()']], r.text);
  }, 60_000);
});

// `bake check` prepares the first screen too, and does not link the FormatJS package react-intl needs.
test('react: the real react-intl passes when it shows no time or number, and is named when it does', async () => {
  const [message, number] = await Promise.all(
    ['<FormattedMessage id="hi" />', '<FormattedNumber value={5} />'].map((shown) =>
      build(
        {
          'bake.config.ts': "export default { targets: ['mac'], locales: ['en'] };\n",
          'src/App.tsx': `import { FormattedMessage, FormattedNumber, IntlProvider } from 'react-intl';
export function App() {
  return <IntlProvider locale="en" messages={{ hi: 'Hello' }}><bake-text>${shown}</bake-text></IntlProvider>;
}
`,
        },
        { command: 'check' },
      ),
    ),
  );
  assert.equal(message.ok, true, message.text);
  assert.deepEqual(
    number.reads.map((e: any) => e[2]),
    ['the first render reads Intl.NumberFormat [en]'],
    number.text,
  );
  assert.match(number.messages, /read by the package .* \(src\/App\.tsx -> react-intl/);
}, 60_000);

test('react: alert() in the first render is an error, though the host adds it after the prelude', async () => {
  const r = await build({
    'src/App.tsx': `export function App() {\n  alert('Hi');\n  return <bake-text>hi</bake-text>;\n}\n`,
  });
  assert.deepEqual(r.reads, [['src/App.tsx', 2, 'the first render reads alert()']], r.text);
  assert.equal(r.baked, false);
}, 60_000);
