// node --test tests/aot-check        (also run by tools/check.ts; runs on macOS and Windows)
//
// AOT fast-path checker (rules 1-6; strict by default: findings are errors; warnings only with
// --no-strict-aot or "bakenative": { "strictAot": false }):
//   fixtures/<rule>.fail.tsrx   `// expect: <rule> <line> …`: exactly those findings (rule, line), each
//                               with a column, a why and a fix
//   fixtures/<rule>.pass.tsrx   `// expect: (none)`
//   (HTML tags do not build, so a case about a host element that must stay one is an `<svg>`)
// plus: rule 4 against the real compiler + runtime (each case of the template-program fixtures is
// built for a native target and its rows' mount ops are read from the op stream: reported <=> no
// single `mount-template-run`); no findings on any examples/* app or @bake-native/octane .tsrx (every
// example passes strict AOT), only the listed `bake-allow` sites; the escape hatch is counted with
// its reason; `bake build` fails by default before writing a target (each error names the site, the
// rule number, the fix and both ways out); with --no-strict-aot / "strictAot": false it reports the
// warnings (text and --json), ends with "strict AOT is off" and the build passes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import {
  RULES,
  checkProject,
  checkSource,
  formatReport,
  jsonReport,
  resolveStrictAot,
} from '../../packages/octane/compiler/aot-check.ts';
import { defaultHermesc, nativeTool } from '../../packages/cli/dist/internal.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../..');
const bake = join(repo, 'packages/cli/dist/bake.js');
const fixtures = join(here, 'fixtures');

function expectation(text) {
  const e = text.match(/expect:\s*([^\n]+)/)?.[1].trim();
  if (!e || e === '(none)') return [];
  const [rule, ...lines] = e.split(/\s+/);
  return lines.map((l) => `${rule}:${l}`);
}

// One fix text per failing fixture line: the suggestion a user acts on.
const FIX = {
  'trackable-expression.fail.tsrx': {
    17: 'useState(() => …)',
    20: '.toSorted()',
    21: 'make `stamp` pure',
    23: 'keep `clicks` in state',
    24: 'keep the value in state',
  },
  'for-key.fail.tsrx': {
    10: 'key r.id',
    13: "item's identity",
    16: 'unique per item',
    19: 'derive the key from the item',
    22: 'compute it once outside the template',
  },
  'control-flow.fail.tsrx': {
    12: '@switch',
    13: 'write the props out',
    14: '`@for` header',
    15: 'markup between the tags',
    16: 'keep one of them',
    17: '@if (cond)',
    18: '@if (cond)',
    19: '@for (const item of items; key item.id)',
    20: 'remove the braces',
  },
  'template-program.fail.tsrx': {
    29: 'wrap the row in one element',
    37: 'bind the difference',
    42: 'make the component the row itself',
    47: 'drop the `ref` from the row',
    52: 'use one handler for `click`',
    57: 'always pass a function',
    62: 'pass `onPick` here, or default it inside Pick',
    67: "`{r.on ? 'on' : ''}`",
    72: 'bind the difference',
    77: 'render the inner list as its own `@for`',
    82: 'bind the difference',
  },
  'signals.fail.tsrx': {
    11: 'const nameText$ = derived$',
    12: 'create it once at module scope',
    14: 'bind the handle itself: `{count$}`',
    15: 'derived$',
    18: '(event) => count$.get()(event)',
    20: 'derive the value next to where `r.value$` is created',
  },
  'static-style.fail.tsrx': {
    12: 'token map',
    15: 'whole literal class strings',
    16: 'token map',
    17: 'whole literal class strings',
    18: 'literal keys',
    19: 'literal keys',
    20: 'literal keys',
    21: 'literal keys',
  },
};

// Sites in examples/* kept on the slow path on purpose, each with an `bake-allow` and its reason.
// Everything else is fixed in the example (a new finding fails the test; so does a removed allow).
const ALLOWED_EXAMPLE_SITES = [
  // <Image> counts its load events, so a row is no plain host row.
  'examples/images/src/App.tsrx:25 aot-template-program',
];

// ---------------------------------------------------------------- rule 4 oracle (native build)

/** Why the native op-stream oracle cannot run here, or null. */
function nativeUnavailable() {
  const hermesc = defaultHermesc();
  if (!hermesc || !existsSync(hermesc)) return 'hermesc is not built (pnpm hermes, or BAKE_HERMESC)';
  try {
    nativeTool('bake-css-lint');
  } catch (e) {
    return `bake-css-lint is unavailable: ${String(e.message).split('\n')[0]}`;
  }
  return null;
}

/** Temp app dir whose node_modules is the repo's (apps supply octane and vite). */
function tempApp(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'), 'junction');
  mkdirSync(join(dir, 'src'));
  return dir;
}

/**
 * Builds `fixture` as an app for a native target, mounts it with a stub host and returns, per
 * `<View class="case">` in source order, the ops placed directly under that container.
 */
function mountCases(fixture) {
  const dir = tempApp('bake-aot-oracle-');
  try {
    cpSync(join(fixtures, fixture), join(dir, 'src/App.tsrx'));
    // With host templates on, the build's first render has no nodes to look at.
    writeFileSync(join(dir, 'bake.config.ts'), 'export default { targets: ["windows"], allowEmptyFirstScreen: true };');
    const b = spawnSync(
      process.execPath,
      [bake, 'build', '--root', dir, '--target', 'windows', '--no-aot-check', '--no-strict-aot', '--json'],
      // Rule 4 speaks about template runs, which a build emits only with host templates on (f3f6cc676).
      { encoding: 'utf8', env: { ...process.env, BAKE_HOST_TEMPLATES: '1' } },
    );
    assert.equal(b.status, 0, b.stderr + b.stdout.slice(0, 2000));
    const batches = [];
    const ctx = createContext({
      __host: {
        post(ch, p) {
          if (ch === 'batch') batches.push(JSON.parse(p));
        },
      },
      console,
      queueMicrotask,
      Math,
      Date,
      JSON,
      Intl,
      performance: { now: () => 0 },
    });
    ctx.globalThis = ctx;
    const run = (file) => runInContext(readFileSync(join(dir, 'dist/windows', file), 'utf8'), ctx, { filename: file });
    // app.js loads the app from a chunk. The stub host has no engine, so the bridge goes away
    // before the app starts and the ops arrive as batches.
    ctx.__bn = {
      evalChunk(file) {
        delete ctx.__bn;
        run(file.replace(/\.hbc$/, '.js'));
      },
    };
    run('app.js');
    const ops = batches[0]?.commands ?? [];
    const cases = ops
      .filter((o) => o.op === 'create' && o.props?.class === 'case')
      .map((o) => o.id)
      .sort((a, b) => a - b);
    return cases.map((id) => ops.filter((o) => o.parent === id));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Source lines of each `<View class="case">`, in order. */
function caseLines(text) {
  return text.split(/\r?\n/).flatMap((l, i) => (/^\s*<View class="case">\s*$/.test(l) ? [i + 1] : []));
}

test('every rule has a failing and a passing fixture', () => {
  const files = readdirSync(fixtures);
  for (const id of Object.keys(RULES)) {
    const base = id.replace(/^aot-/, '');
    assert.ok(files.includes(`${base}.fail.tsrx`), `no failing fixture for ${id}`);
    assert.ok(files.includes(`${base}.pass.tsrx`), `no passing fixture for ${id}`);
  }
});

for (const file of readdirSync(fixtures).filter((f) => f.endsWith('.tsrx'))) {
  test(`fixture ${file}`, () => {
    const text = readFileSync(join(fixtures, file), 'utf8');
    const findings = checkSource(text, file);
    const got = findings.map((f) => `${f.rule}:${f.line}`).sort();
    assert.deepEqual(
      got,
      expectation(text).sort(),
      findings.map((f) => `${f.line}:${f.column} ${f.rule} ${f.message}`).join('\n'),
    );
    for (const f of findings) {
      assert.equal(f.severity, 'warning');
      assert.ok(f.column >= 1 && f.endLine >= f.line, JSON.stringify(f));
      assert.ok(f.message && f.why.length > 40 && f.fix.length > 5, JSON.stringify(f));
      const fix = FIX[file]?.[f.line];
      if (fix) assert.ok(f.fix.includes(fix), `${file}:${f.line}: fix "${f.fix}" lacks "${fix}"`);
    }
    if (file.endsWith('.fail.tsrx'))
      assert.equal(
        Object.keys(FIX[file] ?? {}).every((l) => findings.some((f) => f.line === Number(l))),
        true,
      );
  });
}

test('rule 4 matches the compiler and runtime: reported cases are exactly the rows without one mount-template-run', (t) => {
  const why = nativeUnavailable();
  if (why) {
    t.skip(why);
    return;
  }
  for (const fixture of ['template-program.fail.tsrx', 'template-program.pass.tsrx', 'built-in-views.fail.tsrx']) {
    const text = readFileSync(join(fixtures, fixture), 'utf8');
    const starts = caseLines(text);
    const findings = checkSource(text, fixture).filter((f) => f.rule === 'aot-template-program');
    const mounted = mountCases(fixture);
    assert.equal(
      mounted.length,
      starts.length,
      `${fixture}: ${mounted.length} case containers in the op stream, ${starts.length} in the source`,
    );
    starts.forEach((line, i) => {
      const end = starts[i + 1] ?? Infinity;
      const reported = findings.filter((f) => f.line > line && f.line < end);
      const ops = mounted[i];
      const run = ops.length === 1 && ops[0].op === 'mount-template-run' && ops[0].count === 4;
      const got = ops.map((o) => o.op + (o.count ? `x${o.count}` : '')).join(' ');
      assert.equal(
        reported.length > 0,
        !run,
        `${fixture} case at line ${line}: ${reported.length ? `reported (${reported[0].message})` : 'not reported'}, but the rows mounted as: ${got}`,
      );
    });
  }
}, 95_000);

test('a pass-through View or Text is checked as the host element the build puts in its place', () => {
  const check = (body) =>
    checkSource(
      `import { Image, Text, View } from '@bake-native/octane';

export function App(props) @{
  <section>
${body}
  </section>
}
`,
      'App.tsrx',
    ).map((f) => `${f.line}:${f.column} ${f.rule} ${f.message}`);
  // A row of built-in views is one host plan, as the same row of elements is. Image reads its
  // props, so it stays a component.
  assert.deepEqual(
    check(`    @for (const r of props.rows; key r.id) {
      <View class="row"><Text class="name">{r.name}</Text></View>
    }
    @for (const r of props.rows; key r.id) {
      <div class="row"><Text class="name">{r.name}</Text><Image source={r.logo} /></div>
    }`),
    ['9:58 aot-template-program component <Image> inside a `@for` row.'],
  );
  // The host rules apply to it, with the name the author wrote.
  assert.deepEqual(
    check(`    <View class={'cell ' + props.tone} />
    <div class={'cell ' + props.tone} />
    <Text class={'name ' + props.tone}>{props.name}</Text>
    <View class="a" class="b" />`),
    [
      "5:28 aot-static-style `class` on <View> is built from `props.tone`: `'cell ' + props.tone`.",
      "6:27 aot-static-style `class` on <div> is built from `props.tone`: `'cell ' + props.tone`.",
      "7:28 aot-static-style `class` on <Text> is built from `props.tone`: `'name ' + props.tone`.",
      '8:21 aot-control-flow `class` is set twice on <View>.',
    ].sort(),
  );
  // A style the component may have to normalize (a spread can carry React Native shorthands such as
  // paddingHorizontal) keeps the component (8b546c81e), so only the element's spread is a finding.
  assert.deepEqual(
    check(`    <Text style={{ ...props.style }}>{props.name}</Text>
    <span style={{ ...props.style }}>{props.name}</span>`),
    ['6:20 aot-static-style spread `{...props.style}` in a style object on <span>.'],
  );
  // A use that stays a component is still one: a `ref`, and every use in a file with a scoped
  // <style> block.
  assert.deepEqual(
    check(`    @for (const r of props.rows; key r.id) {
      <div class="row"><View class="tile" ref={r.tile} /><Text class="name">{r.name}</Text></div>
    }`),
    ['6:24 aot-template-program component <View> inside a `@for` row.'],
  );
  assert.deepEqual(
    check(`    @for (const r of props.rows; key r.id) {
      <div class="row"><Text class="name">{r.name}</Text></div>
    }
    <style>
      .row { padding: 8px; }
    </style>`),
    ['6:24 aot-template-program component <Text> inside a `@for` row.'],
  );
});

test('an attribute written twice on a View or Text is reported, with or without a spread between', () => {
  const check = (body, imports = `import { Image, Text, View } from '@bake-native/octane';`) =>
    checkSource(`${imports}\n\nexport function App(props) @{\n${body}\n}\n`, 'App.tsrx').map(
      (f) => `${f.line}:${f.column} ${f.rule} ${f.message}`,
    );
  const twice = (at, name, tag) => `${at} aot-control-flow \`${name}\` is set twice on <${tag}>.`;

  for (const tag of ['View', 'Text', 'view', 'text']) {
    assert.deepEqual(check(`<${tag} class="a" class="b" />`), [twice('4:17', 'class', tag)]);
    assert.deepEqual(check(`<${tag} class="a" {...props.rest} class="b" />`), [twice('4:33', 'class', tag)]);
    assert.deepEqual(check(`<${tag} id="a" {...props.rest} id="b" />`), [twice('4:30', 'id', tag)]);
    // `className` is another spelling of `class`.
    assert.deepEqual(check(`<${tag} class="a" className="b" />`), [twice('4:17', 'className', tag)]);

    // One attribute after a spread overrides the spread value, and one before it is a default.
    assert.deepEqual(check(`<${tag} {...props.rest} class="a" />`), []);
    assert.deepEqual(check(`<${tag} class="a" {...props.rest} id="b" />`), []);
  }

  // Each way to get the component: another name, a namespace, and a file with a scoped style.
  assert.deepEqual(check(`<Box class="a" class="b" />`, `import { View as Box } from '@bake-native/octane';`), [
    twice('4:16', 'class', 'Box'),
  ]);
  assert.deepEqual(check(`<Bake.Text class="a" class="b" />`, `import * as Bake from '@bake-native/octane';`), [
    twice('4:22', 'class', 'Bake.Text'),
  ]);
  assert.deepEqual(check(`<><View class="a" class="b" /><style>.a { color: red; }</style></>`), [
    twice('4:19', 'class', 'View'),
  ]);

  // A component of the app that is only called View is not the built-in one.
  assert.deepEqual(check(`<View class="a" class="b" />`, `import { View } from './view.tsrx';`), []);
});

test('examples pass strict AOT (only the listed bake-allow sites) and @bake-native/octane has no findings', () => {
  const roots = readdirSync(join(repo, 'examples'))
    .map((d) => join(repo, 'examples', d))
    .filter((d) => existsSync(join(d, 'src')));
  assert.ok(roots.length >= 10, `examples: ${roots.length}`);
  let files = 0;
  const found = [],
    allowed = [];
  for (const root of roots) {
    const r = checkProject(root, { strict: true });
    files += r.files;
    for (const f of r.findings) found.push({ f, root, r });
    for (const f of r.allowed) allowed.push({ f, root, r });
  }
  const label = ({ f, root }) =>
    `${root
      .slice(repo.length + 1)
      .split('\\')
      .join('/')}/${f.file}:${f.line} ${f.rule}`;
  assert.deepEqual(found.map(label), [], found.map(({ r, root }) => formatReport(r, root)).join('\n'));
  assert.deepEqual(allowed.map(label).sort(), [...ALLOWED_EXAMPLE_SITES].sort());
  const unexplained = allowed.filter(({ f }) => !f.reason?.trim());
  assert.deepEqual(unexplained.map(label), [], 'every bake-allow in examples gives a reason');
  const lib = checkProject(join(repo, 'packages/core'), { dirs: ['.'] });
  assert.deepEqual(lib.findings, [], formatReport(lib, join(repo, 'packages/core')));
  assert.ok(files + lib.files >= 25, `checked ${files + lib.files} .tsrx files`);
});

test('a canary edit in an example is caught (the clean result is not a no-op)', () => {
  const file = join(repo, 'examples/app/src/Todo.tsrx');
  const text = readFileSync(file, 'utf8');
  const broken = text.replace('@for (const t of visible; key t.id)', '@for (const t of visible; index i; key i)');
  assert.notEqual(broken, text);
  // Todo.tsrx is clean; the canary adds exactly one finding.
  const before = checkSource(text, 'Todo.tsrx').map((f) => `${f.rule}:${f.line}`);
  assert.deepEqual(
    checkSource(broken, 'Todo.tsrx')
      .map((f) => `${f.rule}:${f.line}`)
      .filter((k) => !before.includes(k))
      .map((k) => k.split(':')[0]),
    ['aot-for-key'],
  );
});

test('escape hatch: bake-allow with a reason is counted, not reported', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-aot-allow-'));
  try {
    mkdirSync(join(dir, 'src'));
    writeFileSync(
      join(dir, 'src/App.tsrx'),
      [
        "const SIZES = ['s', 'm'];",
        'export function App() @{',
        '  <ul>',
        '    // bake-allow aot-for-key -- two fixed sizes, never reordered',
        '    @for (const s of SIZES) {',
        '      <li>{s}</li>',
        '    }',
        '    @for (const s of SIZES) { <li>{s}</li> } // bake-allow aot-for-key',
        '    @for (const s of SIZES) { <li>{s}</li> }',
        '  </ul>',
        '}',
        '',
      ].join('\n'),
    );
    const r = checkProject(dir);
    assert.deepEqual(
      r.findings.map((f) => f.line),
      [9],
    );
    assert.deepEqual(
      r.allowed.map((f) => [f.line, f.reason]),
      [
        [5, 'two fixed sizes, never reordered'],
        [8, null],
      ],
    );
    const text = formatReport(r, dir);
    assert.match(
      text,
      /2 allowed by bake-allow: src\/App\.tsrx:5 aot-for-key \(two fixed sizes, never reordered\); src\/App\.tsrx:8 aot-for-key \(no reason given\)/,
    );
    assert.equal(jsonReport(r).allowed.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--no-strict-aot: bake build warns (text and --json), says strict AOT is off, still passes; --no-aot-check skips it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-aot-build-'));
  try {
    // The app supplies octane and vite (the bake CLI resolves them from the project).
    symlinkSync(join(repo, 'node_modules'), join(dir, 'node_modules'), 'junction');
    mkdirSync(join(dir, 'src'));
    const names = { 'trackable-expression': 'Trackable', 'for-key': 'ForKey', 'control-flow': 'ControlFlow' };
    let expected = 0;
    for (const [base, name] of Object.entries(names)) {
      const text = readFileSync(join(fixtures, `${base}.fail.tsrx`), 'utf8');
      expected += expectation(text).length;
      // A build refuses a spread and `children` on a host element before this check can warn about
      // them, so the built copy has a `key` there: the same rule on the same line.
      const built = text.replace('{...props.rest}', 'key={props.rest}').replace('children={', 'key={');
      writeFileSync(join(dir, `src/${name}.tsrx`), built);
    }
    writeFileSync(
      join(dir, 'src/App.tsrx'),
      [
        ...Object.values(names).map((n) => `import { App as ${n} } from './${n}.tsrx';`),
        "import { View } from '@bake-native/octane';",
        'export function App() @{',
        `  <View>${Object.values(names)
          .map((n) => `<${n} />`)
          .join('')}</View>`,
        '}',
        '',
      ].join('\n'),
    );

    const json = spawnSync(
      process.execPath,
      [bake, 'build', '--root', dir, '--target', 'web', '--json', '--no-strict-aot'],
      { encoding: 'utf8' },
    );
    assert.equal(json.status, 0, json.stderr + json.stdout.slice(0, 2000));
    const report = JSON.parse(json.stdout);
    assert.equal(report.ok, true, JSON.stringify(report.targets));
    assert.equal(report.aot.warnings, expected);
    assert.equal(report.aot.files, 4);
    assert.deepEqual(Object.fromEntries(Object.entries(report.aot.rules).map(([k, v]) => [k, v.count])), {
      'aot-trackable-expression': 10,
      'aot-for-key': 5,
      'aot-control-flow': 9,
      'aot-template-program': 0,
      'aot-static-style': 0,
      'aot-signals': 0,
    });
    assert.equal(report.aot.strict, false);
    assert.equal(report.aot.off, '--no-strict-aot');
    assert.match(report.aot.optOut, /^strict AOT is off \(--no-strict-aot\)/);
    assert.equal(report.aot.errors, 0);
    assert.equal(report.aot.findings[0].ruleNumber, RULES[report.aot.findings[0].rule].rule);
    const f = report.aot.findings.find((x) => x.rule === 'aot-for-key');
    assert.deepEqual([f.file, f.line, f.column], ['src/ForKey.tsrx', 10, 5]);
    assert.equal('aotText' in report, false);

    const text = spawnSync(process.execPath, [bake, 'build', '--root', dir, '--target', 'web', '--no-strict-aot'], {
      encoding: 'utf8',
    });
    assert.equal(text.status, 0, text.stderr);
    assert.match(
      text.stdout,
      /⚠ src\/ForKey\.tsrx:10:5 {2}aot-for-key \(rule 2\)\n {2}`@for` has no `key`\.\n {2}\s+10 \| {5}@for \(const r of ROWS\) \{\n/,
    );
    assert.match(text.stdout, /why: without a key the compiler synthesizes a positional key/);
    assert.match(text.stdout, /fix: add a key from the item's identity/);
    assert.match(
      text.stdout,
      new RegExp(`AOT fast path: ${expected} warnings in 3 of 4 \\.tsrx files .*the build continues\\n`),
    );
    assert.match(
      text.stdout,
      /\nstrict AOT is off \(--no-strict-aot\); AOT fast-path findings do not fail the build\n/,
    );
    assert.doesNotMatch(text.stdout, /allow: /);
    assert.match(text.stdout, /✓ web /);

    const off = spawnSync(
      process.execPath,
      [bake, 'build', '--root', dir, '--target', 'web', '--json', '--no-aot-check', '--no-strict-aot'],
      { encoding: 'utf8' },
    );
    assert.equal(off.status, 0, off.stderr);
    assert.equal(JSON.parse(off.stdout).aot, undefined);

    const alone = spawnSync(process.execPath, [bake, 'check', '--aot', '--root', dir, '--json', '--no-strict-aot'], {
      encoding: 'utf8',
    });
    assert.equal(alone.status, 0, alone.stderr);
    assert.equal(JSON.parse(alone.stdout).warnings, expected);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 85_000);

test('resolveStrictAot: strict unless explicitly off; the CLI wins over package.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-aot-resolve-'));
  try {
    const pkg = (bakenative) =>
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ name: 'x', ...(bakenative === undefined ? {} : { bakenative }) }),
      );
    assert.deepEqual(resolveStrictAot(dir, undefined), { strict: true, off: null }, 'no package.json: strict');
    pkg(undefined);
    assert.deepEqual(resolveStrictAot(dir, undefined), { strict: true, off: null });
    pkg({ strictAot: 'no' });
    assert.deepEqual(
      resolveStrictAot(dir, undefined),
      { strict: true, off: null },
      'only an explicit false turns it off',
    );
    pkg({ strictAot: true });
    assert.deepEqual(resolveStrictAot(dir, false), { strict: false, off: '--no-strict-aot' });
    pkg({ strictAot: false });
    assert.deepEqual(resolveStrictAot(dir, undefined), {
      strict: false,
      off: '"bakenative": { "strictAot": false } in package.json',
    });
    assert.deepEqual(resolveStrictAot(dir, true), { strict: true, off: null });
    writeFileSync(join(dir, 'package.json'), '{ not json');
    assert.deepEqual(resolveStrictAot(dir, undefined), { strict: true, off: null }, 'unreadable package.json: strict');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('strict AOT by default: bake build fails before any target; --no-strict-aot / "strictAot": false opt out; bake-allow sites pass', () => {
  const dir = tempApp('bake-aot-strict-');
  try {
    for (const base of ['template-program', 'static-style'])
      cpSync(join(fixtures, `${base}.fail.tsrx`), join(dir, `src/${base === 'static-style' ? 'Style' : 'Rows'}.tsrx`));
    writeFileSync(
      join(dir, 'src/App.tsrx'),
      [
        "import { View } from '@bake-native/octane';",
        "import { App as Rows } from './Rows.tsrx';",
        "import { App as Style } from './Style.tsrx';",
        'export function App() @{',
        '  <View><Rows /><Style kind="a" extra={{}} /></View>',
        '}',
        '',
      ].join('\n'),
    );
    const expected = ['template-program', 'static-style'].reduce(
      (n, b) => n + expectation(readFileSync(join(fixtures, `${b}.fail.tsrx`), 'utf8')).length,
      0,
    );
    const run = (...args) => spawnSync(process.execPath, [bake, ...args], { encoding: 'utf8' });

    const failsStrict = (res) => {
      assert.equal(res.status, 1, res.stderr);
      const r = JSON.parse(res.stdout);
      assert.equal(r.ok, false);
      assert.equal(r.aot.strict, true);
      assert.equal(r.aot.errors, expected);
      assert.equal(r.aot.warnings, 0);
      assert.ok(r.aot.findings.every((f) => f.severity === 'error'));
      assert.match(
        r.targets.web.diagnostics[0],
        new RegExp(
          `strict AOT: ${expected} AOT fast-path errors \\(src/Rows\\.tsrx:\\d+:\\d+ aot-template-program \\(rule 4\\).*\\); not built`,
        ),
      );
      assert.match(
        r.targets.web.diagnostics[1],
        /bake-allow <rule> -- <reason>.*--no-strict-aot or "bakenative": \{ "strictAot": false \}/,
      );
      assert.match(r.aot.optOut, /--no-strict-aot/);
      assert.equal(existsSync(join(dir, 'dist/web')), false);
    };
    const passesWarn = (res, off) => {
      assert.equal(res.status, 0, res.stderr + res.stdout.slice(0, 2000));
      const r = JSON.parse(res.stdout);
      assert.equal(r.ok, true);
      assert.equal(r.aot.strict, false);
      assert.equal(r.aot.warnings, expected);
      assert.equal(r.aot.off, off);
      rmSync(join(dir, 'dist'), { recursive: true, force: true });
    };

    // Default (no flag, no package.json): errors, exit 1, nothing built. --strict-aot is the same.
    failsStrict(run('build', '--root', dir, '--target', 'web', '--json'));
    failsStrict(run('build', '--root', dir, '--target', 'web', '--json', '--strict-aot'));
    // Each error names the site and rule number, the fix, the allow comment; the summary the opt-outs.
    const text = run('build', '--root', dir, '--target', 'web');
    assert.equal(text.status, 1);
    assert.match(text.stderr, /✗ src\/Rows\.tsrx:29:9 {2}aot-template-program \(rule 4\)\n/);
    assert.match(
      text.stderr,
      /\n {2}fix: .+\n {2}allow: \/\/ bake-allow aot-template-program -- <reason> on this line or alone on the line above\n/,
    );
    assert.match(
      text.stderr,
      new RegExp(
        `AOT fast path: ${expected} errors in 2 of 3 \\.tsrx files .*the build fails \\(strict AOT is the default\\)\\n {2}to allow one site: // bake-allow <rule> -- <reason> .*; to turn strict AOT off for the app: --no-strict-aot or "bakenative": \\{ "strictAot": false \\} in package\\.json\\n`,
      ),
    );
    assert.doesNotMatch(text.stderr, /strict AOT is off/);
    assert.match(text.stderr, /✗ web /);

    // --no-aot-check alone cannot switch strict off (it needs the explicit opt-out too).
    const skip = run('build', '--root', dir, '--target', 'web', '--json', '--no-aot-check');
    assert.equal(skip.status, 1);
    assert.match(
      JSON.parse(skip.stdout).targets.web.diagnostics[0],
      /--no-aot-check skips the AOT fast-path check, which strict AOT \(the default\) needs; turn strict off too: --no-strict-aot/,
    );
    const both = run('build', '--root', dir, '--target', 'web', '--json', '--strict-aot', '--no-aot-check');
    assert.equal(both.status, 1);
    assert.match(JSON.parse(both.stdout).targets.web.diagnostics[0], /strict AOT \(--strict-aot\) needs/);
    const skipOff = run('build', '--root', dir, '--target', 'web', '--json', '--no-aot-check', '--no-strict-aot');
    assert.equal(skipOff.status, 0, skipOff.stdout.slice(0, 2000));
    assert.equal(JSON.parse(skipOff.stdout).aot, undefined);
    rmSync(join(dir, 'dist'), { recursive: true, force: true });

    // CLI opt-out: warnings, the build passes, the text report ends with "strict AOT is off".
    passesWarn(run('build', '--root', dir, '--target', 'web', '--json', '--no-strict-aot'), '--no-strict-aot');
    const offText = run('build', '--root', dir, '--target', 'web', '--no-strict-aot');
    assert.equal(offText.status, 0);
    assert.match(offText.stdout, /⚠ src\/Rows\.tsrx:29:9 {2}aot-template-program \(rule 4\)\n/);
    assert.match(
      offText.stdout,
      /the build continues\n(?: {2}.*\n)?strict AOT is off \(--no-strict-aot\); AOT fast-path findings do not fail the build\n/,
    );
    rmSync(join(dir, 'dist'), { recursive: true, force: true });

    // --strict-aot and --no-strict-aot together are a usage error.
    assert.equal(run('build', '--root', dir, '--target', 'web', '--strict-aot', '--no-strict-aot').status, 2);

    // bake check --aot: exit 1 by default and with --strict-aot; 0 with --no-strict-aot.
    assert.equal(run('check', '--aot', '--root', dir, '--json').status, 1);
    assert.equal(run('check', '--aot', '--root', dir, '--json', '--strict-aot').status, 1);
    const aotOff = run('check', '--aot', '--root', dir, '--no-strict-aot');
    assert.equal(aotOff.status, 0);
    assert.match(aotOff.stdout, /\nstrict AOT is off \(--no-strict-aot\)/);

    // package.json opt-out: the same as --no-strict-aot; --strict-aot overrides it.
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'strict-app', private: true, bakenative: { strictAot: false } }),
    );
    passesWarn(
      run('build', '--root', dir, '--target', 'web', '--json'),
      '"bakenative": { "strictAot": false } in package.json',
    );
    const pkgText = run('check', '--aot', '--root', dir);
    assert.equal(pkgText.status, 0);
    assert.match(pkgText.stdout, /\nstrict AOT is off \("bakenative": \{ "strictAot": false \} in package\.json\)/);
    failsStrict(run('build', '--root', dir, '--target', 'web', '--json', '--strict-aot'));
    // "strictAot": true is strict too (and explicit about it).
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'strict-app', private: true, bakenative: { strictAot: true } }),
    );
    failsStrict(run('build', '--root', dir, '--target', 'web', '--json'));
    passesWarn(run('build', '--root', dir, '--target', 'web', '--json', '--no-strict-aot'), '--no-strict-aot');
    rmSync(join(dir, 'package.json'));

    // A strict app passes once every site is fixed or allowed with a reason.
    for (const f of ['Rows', 'Style']) rmSync(join(dir, `src/${f}.tsrx`));
    writeFileSync(
      join(dir, 'src/App.tsrx'),
      [
        "import { Text, View } from '@bake-native/octane'; const ROWS = [{ id: 1, kind: 'a' }, { id: 2, kind: 'b' }];",
        'export function App() @{',
        '  <View>',
        '    @for (const r of ROWS; key r.id) {',
        '      // bake-allow aot-static-style -- two kinds, one rule each in app.css',
        "      <View class={'kind-' + r.kind}><Text>{r.kind}</Text></View>",
        '    }',
        '  </View>',
        '}',
        '',
      ].join('\n'),
    );
    const clean = run('build', '--root', dir, '--target', 'web', '--json');
    assert.equal(clean.status, 0, clean.stdout.slice(0, 2000));
    const ok = JSON.parse(clean.stdout);
    assert.equal(ok.ok, true);
    assert.equal(ok.aot.errors, 0);
    assert.deepEqual(
      ok.aot.allowed.map((f) => [f.rule, f.line, f.reason]),
      [['aot-static-style', 6, 'two kinds, one rule each in app.css']],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 115_000);
