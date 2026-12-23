// pnpm exec vitest run packages/cli/test/intl-indirect.test.ts
// Intl members Hermes lacks, reached in a way that can hide the name (#505). Each row is a component
// of its own, checked by `bake check` after the renderer's compiler and the bundler have run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { intlPlan } from '@bake-native/compiler';
import { parseAst } from 'vite';
import { beforeAll, describe, test } from 'vitest';
import { intlFindings } from '../src/intl-lint.ts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const bake = join(repo, 'packages/cli/dist/bake.js');

/** `undefined` on Hermes. `Direct` is the control: the check has always found it. `k` is a string and `a`, `b` are dates that only the running app knows. */
const REFUSED: Record<string, string> = {
  Direct: `const v = new Intl.PluralRules('ko').select(1);`,
  ConstantName: `const n = 'PluralRules'; const v = new Intl[n]('ko').select(1);`,
  DynamicName: `const v = new Intl['Plural' + k]('ko').select(1);`,
  LetAlias: `let i = Intl; const v = new i.PluralRules('ko').select(1);`,
  SpreadCopy: `const all = { ...Intl }; const v = new all.ListFormat('ko').format([k]);`,
  PassedOn: `const v = make(Intl).select(1);`,
  ReflectGet: `const v = new (Reflect.get(Intl, 'Locale'))('ko').language;`,
  GlobalAlias: `const g = globalThis; const v = new g.Intl.ListFormat('ko').format([k]);`,
  DateRange: `const v = new Intl.DateTimeFormat('ko').formatRange(a, b);`,
  DateRangeParts: `const f = new Intl.DateTimeFormat('ko'); const v = f.formatRangeToParts(a, b).length;`,
  NumberRange: `const v = new Intl.NumberFormat('ko').formatRange(1, k.length);`,
  NumberRangeParts: `const f = new Intl.NumberFormat('ko'); const v = f.formatRangeToParts(1, k.length).length;`,
};

/** Works on Hermes, or asks first. */
const ALLOWED: Record<string, string> = {
  GuardedApi: `const v = typeof Intl.PluralRules !== 'undefined' ? new Intl.PluralRules('ko').select(1) : 'other';`,
  GuardedRange: `const f = new Intl.DateTimeFormat('ko'); const v = typeof f.formatRange === 'function' ? f.formatRange(a, b) : f.format(a);`,
  OptionalRange: `const f = new Intl.DateTimeFormat('ko'); const v = f.formatRange?.(a, b) ?? f.format(a);`,
  BuiltInByAlias: `let i = Intl; const v = new i.NumberFormat('ko').format(k.length);`,
  BuiltInByName: `const n = 'NumberFormat'; const v = new Intl[n]('ko').format(k.length);`,
  UnknownRange: `const v = (a as any).formatRange(b, b);`, // a warning, see intl-build.test.ts
  OwnFormatRange: `const picker = { formatRange: (x: Date, y: Date) => x < y }; const v = picker.formatRange(a, b);`,
  IntlExists: `const v = typeof Intl === 'undefined' ? 'no' : 'yes';`,
};

const rows = { ...REFUSED, ...ALLOWED };
const MAKE = `const make = (i: typeof Intl) => new i.PluralRules('ko');`;
const LINE = 5; // of the row's code in its file, for both renderers

const RENDERERS = {
  react: {
    ext: 'tsx',
    row: (name: string, code: string) => `import { Text } from '@bake-native/react';
${name === 'PassedOn' ? MAKE : ''}

export function ${name}({ k, a, b }: { k: string; a: Date; b: Date }) {
  ${code}
  return <Text>{String(v)}</Text>;
}
`,
    app: (names: string[]) => `import { View } from '@bake-native/react';
${names.map((n) => `import { ${n} } from './${n}.tsx';`).join('\n')}

export default function App() {
  const p = { k: String(Date.now()), a: new Date(0), b: new Date() };
  return <View>${names.map((n) => `<${n} {...p} />`).join('')}</View>;
}
`,
  },
  octane: {
    ext: 'tsrx',
    row: (name: string, code: string) => `// ${name}
${name === 'PassedOn' ? MAKE : ''}

export function ${name}({ k, a, b }: { k: string; a: Date; b: Date }) @{
  ${code}
  <text>{String(v)}</text>
}
`,
    app: (names: string[]) => `${names.map((n) => `import { ${n} } from './${n}.tsrx';`).join('\n')}

export function App() @{
  const p = { k: String(Date.now()), a: new Date(0), b: new Date() };
  <view>${names.map((n) => `<${n} {...p} />`).join('')}</view>
}
`,
  },
};

/** The Intl findings of `bake check` as "file:line", and everything it printed. */
function findings(renderer: keyof typeof RENDERERS) {
  const { ext, row, app } = RENDERERS[renderer];
  const root = mkdtempSync(join(tmpdir(), 'bake-intl-indirect-'));
  try {
    symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
    mkdirSync(join(root, 'src'));
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({
        name: 'intl-indirect',
        private: true,
        type: 'module',
        dependencies: { [`@bake-native/${renderer}`]: '*', [renderer]: '*', vite: '*' },
      }),
    );
    writeFileSync(join(root, 'bake.config.ts'), "export default { targets: ['android'] };\n");
    for (const [name, code] of Object.entries(rows)) writeFileSync(join(root, `src/${name}.${ext}`), row(name, code));
    writeFileSync(join(root, `src/App.${ext}`), app(Object.keys(rows)));
    const run = spawnSync(process.execPath, [bake, 'check', '--target', 'android', '--root', root, '--json'], {
      cwd: repo,
      encoding: 'utf8',
    });
    const { errors, diagnostics }: { errors: any[]; diagnostics?: string[] } = JSON.parse(run.stdout).targets.android;
    // A check that broke on the way reports no findings, which must not look like an allowed app.
    assert.ok(errors.length, `bake check found nothing: ${diagnostics?.join('\n')}\n${run.stderr}`);
    return {
      intl: new Set(errors.filter((e) => e.id === 'intl-unsupported').map((e) => `${e.file}:${e.line}`)),
      others: errors.filter((e) => e.id !== 'intl-unsupported'),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe.each(['react', 'octane'] as const)('without locales, %s', (renderer) => {
  let checked: ReturnType<typeof findings>;
  beforeAll(() => {
    checked = findings(renderer);
  }, 120_000);
  const place = (name: string) => `src/${name}.${RENDERERS[renderer].ext}:${LINE}`;

  test('the app has no other error', () => assert.deepEqual(checked.others, []));
  test.each(Object.keys(REFUSED))('%s stops the build at its line', (name) => {
    assert.ok(checked.intl.has(place(name)), `no finding at ${place(name)}; got ${[...checked.intl].join(', ')}`);
  });
  test.each(Object.keys(ALLOWED))('%s is allowed', (name) => {
    assert.ok(!checked.intl.has(place(name)), `unexpected finding at ${place(name)}`);
  });
});

const EXTENSIONS = [
  'DisplayNames',
  'DurationFormat',
  'ListFormat',
  'Locale',
  'PluralRules',
  'RelativeTimeFormat',
  'Segmenter',
  'supportedValuesOf',
];
const program = (code: string) => parseAst(`function f(k, a, b, make) { ${code} return v; } f();`);
const where = (offset: number) => ({ file: 'app.js', line: 1, column: offset + 1 });
const linked = (code: string) => intlPlan([program(code)], ['ko'])?.apis.toSorted() ?? [];

describe('with locales', () => {
  test.each(['DynamicName', 'SpreadCopy', 'PassedOn'])(
    '%s links all eight APIs, because the name is not known',
    (row) => {
      assert.deepEqual(linked(REFUSED[row]), EXTENSIONS);
      assert.deepEqual(intlFindings({ program: program(REFUSED[row]), where }, 'android', true).errors, []);
    },
  );

  // The bundler inlines ConstantName, LetAlias and GlobalAlias, so their names are known by then.
  test('ReflectGet links only Locale', () => assert.deepEqual(linked(REFUSED.ReflectGet), ['Locale']));

  test.each(['DateRange', 'DateRangeParts', 'NumberRange', 'NumberRangeParts'])(
    '%s is still an error, because no language data adds it',
    (row) => {
      assert.equal(intlFindings({ program: program(REFUSED[row]), where }, 'android', true).errors.length, 1);
    },
  );

  test.each(['BuiltInByAlias', 'BuiltInByName', 'IntlExists', 'GuardedRange', 'OptionalRange'])(
    '%s links nothing',
    (row) => {
      assert.deepEqual(linked(ALLOWED[row]), []);
    },
  );
});
