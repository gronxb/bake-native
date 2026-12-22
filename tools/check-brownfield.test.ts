// tools/check-brownfield.ts: the repository passes, and each kind of drift between the two
// platforms or the Brownfield app's two tabs (React, Octane) fails it.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath } from 'node:url';
import {
  APP,
  ENTRY,
  RENDERER,
  RENDERERS,
  detectExampleRenderers,
  exceptions,
  problems,
  rows,
} from '../examples/brownfield-catalog.ts';
import { APPS, check, documentTags } from './check-brownfield.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const def = () => JSON.parse(readFileSync(join(repo, 'examples/brownfield-catalog.json'), 'utf8'));

test('document tags are syntax, not strings, comments, types, component names or SVG', () => {
  const source = `// <div>
    /* <input /> */ const example = '<button>문자</button>';
    const result = call<span>(example);
    const tree = <><Card.div /><Svg><title>Icon</title><path /></Svg>
      <svg><text><tspan /></text></svg>{/* <a /> */}
      <div>{ok && <span />}</div>
      <button
        disabled />
    </>;`;
  for (const file of ['sample.ts', 'sample.tsx']) {
    assert.deepEqual(
      documentTags(file, source).map((message) => message.split(';')[0]),
      [
        `${file}:6: HTML document tag <div>`,
        `${file}:6: HTML document tag <span>`,
        `${file}:7: HTML document tag <button>`,
      ],
    );
  }
  assert.deepEqual(documentTags('App.tsx', 'const form = <view><input onChangeText={edit} /></view>;'), []);
  assert.deepEqual(documentTags('cast.ts', 'const result = <div>value;'), []);
  assert.match(documentTags('broken.tsx', 'const x = <div>')[0], /cannot check markup/);
});

test('checks nested files once per catalog directory, including Octane blocks and JS', () => {
  const root = sandbox();
  try {
    const { rows } = def();
    const shared = rows.find((r) => rows.some((other) => other !== r && other.example === r.example));
    const dir = join(root, shared.example, 'src/nested');
    mkdirSync(dir);
    for (const file of ['README.tsx', 'A.test.tsx', 'A.web.tsrx', 'A.d.ts']) writeFileSync(join(dir, file), '<p />');
    writeFileSync(join(dir, 'A.tsrx'), 'function A() @{ @if (show) { <h1>Heading</h1> } }');
    writeFileSync(join(dir, 'B.js'), 'const b = <input />;');
    writeFileSync(join(dir, 'C.jsx'), 'const c = <section />;');
    assert.deepEqual(
      check({ root }).problems.map((problem) => problem.split(';')[0]),
      [
        `${shared.example}/src/nested/A.tsrx:1: HTML document tag <h1>`,
        `${shared.example}/src/nested/B.js:1: HTML document tag <input>`,
        `${shared.example}/src/nested/C.jsx:1: HTML document tag <section>`,
      ],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the repository: both tabs list the definition, with no exceptions', () => {
  const r = check();
  assert.deepEqual(r.problems, []);
  assert.deepEqual(exceptions(), [], 'every catalog row is on iOS and Android');
  for (const renderer of RENDERERS)
    assert.deepEqual(
      rows('ios', undefined, { renderer }).map((r) => r.id),
      rows('android', undefined, { renderer }).map((r) => r.id),
    );
});

test("one app; each tab lists only its renderer's rows, each with its embedded section", () => {
  const d = def();
  assert.deepEqual(APP, { name: 'Brownfield', id: 'com.bakenative.examples.brownfield' });
  assert.deepEqual(RENDERERS, ['react', 'octane', 'vanilla'], 'the bundle folders in catalog order');
  assert.deepEqual(
    RENDERERS.map((r) => RENDERER[r].label),
    ['React', 'Octane', 'JavaScript'],
  );
  for (const renderer of RENDERERS) {
    const own = rows('ios', d, { renderer });
    if (renderer === 'vanilla') {
      assert.deepEqual(
        own.map((row) => [row.id, row.section, row.example]),
        [['core-tree', 'screen', 'examples/vanilla']],
      );
    } else {
      assert.ok(own.length > 1);
      assert.ok(
        own.some((r) => r.section === 'embedded' && r.id === 'order'),
        `${renderer}: the order screen`,
      );
    }
    assert.ok(own.every((r) => r.renderer === renderer));
    for (const r of own)
      assert.ok(
        detectExampleRenderers(join(repo, r.example)).includes(renderer),
        `${renderer}: ${r.example} has src/${ENTRY[renderer]} or ${renderer} scheme entries`,
      );
  }
  // Check the React ports and the number of Octane rows, including test fixtures.
  const reactRows = rows('ios', d, { renderer: 'react' });
  assert.ok(reactRows.some((r) => r.id === 'react-shadcn-base'));
  assert.equal(reactRows.find((r) => r.id === 'holo-cards')?.example, 'examples/holo-cards/react');
  assert.equal(reactRows.find((r) => r.id === 'streaming-chat')?.example, 'examples/streaming-chat/react');
  assert.equal(reactRows.find((r) => r.id === 'binary-fetch')?.example, 'examples/binary-fetch/react');
  assert.equal(reactRows.find((r) => r.id === 'router')?.example, 'examples/router/react');
  // The Octane tab lists every Octane row of the catalog that iOS does not skip, test fixtures
  // included, and nothing else.
  assert.deepEqual(
    rows('ios', d, { renderer: 'octane' }).map((r) => r.id),
    d.rows.filter((r) => r.renderer === 'octane' && !r.skip?.ios && !r.e2e).map((r) => r.id),
  );
  // Every Octane screen but the starter app has a React version in the React tab (shadcn's is
  // examples/react-shadcn-base); the starter app is the Octane tab's only. The e2e fixtures under tests/
  // (field-focus-value, native-dialogs, ...) may be Octane only: they are listed so their tests run
  // on devices.
  const react = new Set(rows('ios', d, { renderer: 'react' }).map((r) => r.id));
  const twin = { shadcn: 'react-shadcn-base' };
  const octaneOnly = (r) => r.id === 'app' || r.example.startsWith('tests/');
  for (const r of rows('ios', d, { renderer: 'octane' })) {
    if (r.section === 'screen' && !octaneOnly(r))
      assert.ok(react.has(twin[r.id] ?? r.id), `${r.id}: no React version in the React tab`);
  }
  assert.ok(!react.has('app'), 'the starter app is in the Octane tab only');
  // The photo library is drawn by the Octane embedded section only.
  assert.deepEqual(
    d.rows.filter((r) => r.gallery).map((r) => `${r.renderer}:${r.id}`),
    ['octane:order'],
  );
  // The Native Modules tab launches the Octane registry-modules verification suite.
  assert.deepEqual(
    d.rows.filter((r) => r.nativeModules).map((r) => `${r.renderer}:${r.id}`),
    ['octane:registry-modules'],
  );
});

test('each example has one category and at most one row per renderer, even with different ids', () => {
  const d = def();
  const react = d.rows.find((r) => r.id === 'react-shadcn-base');
  assert.equal(react.group, 'shadcn');
  const category = react.category;
  react.category = 'apps';
  assert.ok(problems(d).some((p) => p.includes('group shadcn')));
  react.category = category;
  const extra = d.rows.find((r) => r.id === 'field-focus-value');
  extra.category = category;
  extra.group = 'shadcn';
  assert.ok(problems(d).some((p) => p.includes('group shadcn')));
});

test('an invalid definition fails', () => {
  const d = def();
  d.rows.push({ ...d.rows[0] });
  assert.match(problems(d).join('\n'), /id is used twice in the octane tab/);
  // The same id in the other tab is not a clash (both tabs have an order screen).
  const twice = def();
  assert.equal(twice.rows.filter((r) => r.id === 'order').length, 2);
  assert.deepEqual(problems(twice), []);
  const r = def();
  delete r.rows[0].renderer;
  assert.match(problems(r).join('\n'), /renderer is react or octane or vanilla/);
  const e = def();
  delete e.rows.find((r) => r.section === 'embedded').toolkit.android;
  assert.match(problems(e).join('\n'), /toolkit\.android/);
  const s = def();
  s.rows[0].skip = { android: 'no' };
  assert.match(problems(s).join('\n'), /says why/);
});

test('a skip with its reason is reported, and leaves the row out of that platform only', () => {
  const d = def();
  d.rows[0].skip = { android: 'an example that needs something Android lacks' };
  assert.deepEqual(problems(d), []);
  const octane = { renderer: 'octane' };
  assert.equal(
    rows('android', d, octane).some((r) => r.id === d.rows[0].id),
    false,
  );
  assert.equal(
    rows('ios', d, octane).some((r) => r.id === d.rows[0].id),
    true,
  );
  const root = sandbox();
  try {
    const r = check({ root, def: d });
    assert.deepEqual(r.problems, []);
    assert.ok(r.notes.some((n) => n.includes(`exception: ${d.rows[0].id} (octane) is not on android`)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** A copy of the files the check reads (definition, generator, build scripts, app sources). */
function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'bake-brownfield-'));
  cpSync(join(repo, 'examples/brownfield-catalog.json'), join(root, 'examples/brownfield-catalog.json'));
  for (const r of def().rows) {
    mkdirSync(join(root, r.example, 'src'), { recursive: true });
    writeFileSync(join(root, r.example, 'src', ENTRY[r.renderer]), '');
  }
  for (const app of Object.values(APPS)) {
    cpSync(join(repo, app.script), join(root, app.script));
    cpSync(join(repo, app.sources), join(root, app.sources), { recursive: true });
    for (const r of RENDERERS) rmSync(join(root, app.out(r)), { recursive: true, force: true });
  }
  for (const f of [
    'examples/ios-brownfield/project.yml',
    'examples/android-brownfield/app/build.gradle.kts',
    'examples/android-brownfield/app/src/main/AndroidManifest.xml',
  ])
    cpSync(join(repo, f), join(root, f));
  return root;
}

test("a row's renderer is its example's: an Octane row whose example became React fails", () => {
  const root = sandbox();
  try {
    // shadcn: an Octane screen whose React version is another row (react-shadcn-base), so the moved
    // row clashes with none in the React tab.
    const at = def().rows.findIndex((r) => r.renderer === 'octane' && r.id === 'shadcn');
    const screen = join(root, def().rows[at].example, 'src');
    renameSync(join(screen, 'App.tsrx'), join(screen, 'App.tsx'));
    assert.ok(
      check({ root }).problems.some((problem) =>
        problem.includes('renderer is octane but examples/shadcn has src/App.tsx (react)'),
      ),
    );
    const moved = def();
    moved.rows[at].renderer = 'react';
    // The original React example already occupies the React slot in the shared shadcn group.
    moved.rows[at].group = 'moved-shadcn';
    assert.deepEqual(check({ root, def: moved }).problems, []);
    assert.ok(rows('ios', moved, { renderer: 'react' }).some((r) => r.id === 'shadcn'));
    rmSync(join(screen, 'App.tsx'));
    assert.ok(
      check({ root }).problems.some((problem) =>
        problem.includes('needs src/App.js (plain JavaScript), src/App.tsx (React) or src/App.tsrx (Octane)'),
      ),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('an app id or name that differs from the definition, or a tab folder not in the app, fails', () => {
  const root = sandbox();
  try {
    const yml = join(root, 'examples/ios-brownfield/project.yml');
    writeFileSync(
      yml,
      readFileSync(yml, 'utf8')
        .replace(
          'PRODUCT_BUNDLE_IDENTIFIER: com.bakenative.examples.brownfield',
          'PRODUCT_BUNDLE_IDENTIFIER: org.example.brownfield',
        )
        .replace('- path: App/ReactBundle\n', '- path: App/Other\n'),
    );
    const gradle = join(root, 'examples/android-brownfield/app/build.gradle.kts');
    writeFileSync(
      gradle,
      readFileSync(gradle, 'utf8').replace(
        'applicationId = "com.bakenative.examples.brownfield"',
        'applicationId = "com.bakenative.examples.brownfield.octane"',
      ),
    );
    const p = check({ root }).problems.join('\n');
    assert.match(p, /project\.yml: PRODUCT_BUNDLE_IDENTIFIER is not com\.bakenative\.examples\.brownfield/);
    assert.match(p, /project\.yml: no folder reference App\/ReactBundle/);
    assert.match(p, /build\.gradle\.kts: applicationId is not com\.bakenative\.examples\.brownfield/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a list of its own in an app fails', () => {
  const root = sandbox();
  try {
    assert.deepEqual(check({ root }).problems, []);
    const sh = join(root, APPS.ios.script);
    writeFileSync(sh, readFileSync(sh, 'utf8') + '\nEXAMPLES="app|examples/app|Starter app|Counter"\n');
    writeFileSync(sh, readFileSync(sh, 'utf8') + '\n[ "$name" = app ] && echo mono\n');
    const kt = join(root, APPS.android.sources, 'main/kotlin/Extra.kt');
    writeFileSync(kt, 'val row = "Markets showcase"\n');
    const p = check({ root }).problems.join('\n');
    assert.match(p, /build-octane\.sh: has a literal bundle row/);
    assert.match(p, /build-octane\.sh: a rule by example name \("\$name" = app\)/);
    assert.match(p, /Extra\.kt: the catalog text "Markets showcase"/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a generated catalog that differs from the definition, or a bundle not built, fails', () => {
  const root = sandbox();
  try {
    const out = join(root, APPS.android.out('octane'));
    mkdirSync(out, { recursive: true });
    const list = rows('android', undefined, { renderer: 'octane' }).map((r) => ({
      name: r.id,
      title: r.title,
      subtitle: r.description,
      section: r.section,
      bundle: r.bundle,
      edgeToEdge: r.edgeToEdge,
    }));
    writeFileSync(join(out, 'examples.json'), JSON.stringify(list.filter((e) => e.name !== 'pretext')));
    const p = check({ root }).problems.join('\n');
    assert.match(p, /examples\.json differs from the definition/);
    assert.match(p, /pretext\/app\.hbc is missing/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a React port's copy of its Octane twin's media or spec that differs fails", () => {
  const root = sandbox();
  try {
    const twin = 'tests/images';
    const port = `${twin}/react`;
    assert.ok(
      def().rows.some((r) => r.renderer === 'react' && r.example === port),
      'tests/images has a React port',
    );
    for (const dir of [twin, port]) {
      mkdirSync(join(root, dir, 'src/images'), { recursive: true });
      writeFileSync(join(root, dir, 'src/images/a.png'), 'png');
      mkdirSync(join(root, dir, 'native/share'), { recursive: true });
      writeFileSync(join(root, dir, 'native/share/Share.native.ts'), 'spec');
    }
    // Its own code may differ; a file the twin does not have is the port's own.
    writeFileSync(join(root, port, 'src/styles.css'), 'port');
    writeFileSync(join(root, twin, 'src/styles.css'), 'twin');
    writeFileSync(join(root, port, 'src/images/own.png'), 'own');
    assert.deepEqual(check({ root }).problems, []);
    writeFileSync(join(root, port, 'src/images/a.png'), 'other');
    writeFileSync(join(root, port, 'native/share/Share.native.ts'), 'edited');
    const p = check({ root }).problems.join('\n');
    assert.match(p, /tests\/images\/react\/src\/images\/a\.png: differs from tests\/images\/src\/images\/a\.png/);
    assert.match(p, /tests\/images\/react\/native\/share\/Share\.native\.ts: differs/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('rows of e2e builds only: after the catalog, in --e2e lists only, on both platforms', () => {
  const d = def();
  const e2e = d.rows.filter((r) => r.e2e);
  assert.ok(
    e2e.some((r) => r.title === 'Padded showcase (10 MB app.hbc)'),
    'the padded showcase of tests/e2e/first-frame',
  );
  for (const p of ['ios', 'android']) {
    assert.equal(
      rows(p, d).some((r) => r.pad),
      false,
      `${p}: a catalog build has no e2e row`,
    );
    assert.deepEqual(
      rows(p, d, { e2e: true })
        .slice(-e2e.length)
        .map((r) => r.id),
      e2e.map((r) => r.id),
    );
  }
  const bad = def();
  bad.rows.find((r) => r.e2e).e2e = { padStatements: 0 };
  assert.match(problems(bad).join('\n'), /padStatements/);
  const early = def();
  early.rows.find((r) => r.e2e).order = 1.5;
  assert.match(problems(early).join('\n'), /order|after every catalog row/);
});

test('each platform shows its own text, and each embedded row has its native screen', () => {
  const d = def();
  const order = (p) => rows(p, d, { renderer: 'octane' }).find((r) => r.id === 'order');
  assert.equal(order('ios').title, 'Order screen in UIKit');
  assert.equal(order('android').title, 'Order screen in Android Views');
  assert.notEqual(order('ios').description, order('android').description);
  assert.equal(order('ios').icon, 'list.bullet.rectangle');
  assert.equal(order('android').icon, undefined);
  const bad = def();
  bad.rows[0].android = { subtitle: 'not a field' };
  assert.match(problems(bad).join('\n'), /android\.subtitle/);
});

test("an app that names an example, or lacks an embedded row's screen, fails", () => {
  const root = sandbox();
  try {
    const kt = join(root, APPS.android.screens);
    writeFileSync(kt, readFileSync(kt, 'utf8').replace('"home" ->', '"homescreen" ->'));
    writeFileSync(join(root, APPS.android.sources, 'main/kotlin/Promo.kt'), 'val promoRows = setOf("norrow")\n');
    const swift = join(root, APPS.ios.sources, 'ScreenViewController.swift');
    writeFileSync(swift, readFileSync(swift, 'utf8') + '\nlet promoExamples: Set<String> = ["norrow"]\n');
    const p = check({ root }).problems.join('\n');
    assert.match(p, /CatalogActivity\.kt: no screen for the embedded row home/);
    assert.match(p, /Promo\.kt: names the example "norrow"/);
    assert.match(p, /Promo\.kt: lists norrow by hand/);
    assert.match(p, /ScreenViewController\.swift: lists norrow by hand/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
