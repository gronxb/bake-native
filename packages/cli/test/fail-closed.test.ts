// pnpm exec vitest run packages/cli/test/fail-closed.test.ts
// The fail-closed checks of fail-closed.ts on their own (the fixtures in tests/fail-closed build
// whole apps).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { parseAst } from 'vite';
import {
  allowed,
  checkElement,
  componentDeclarations,
  deadBranches,
  dialogWarnings,
  freeReferences,
  globalIssues,
  globalUsage,
  nativeGlobalsDts,
  SUPPORT,
  HEADER_ICONS,
  headerIconIssues,
  hostEmitIssues,
  liveReferences,
  markupIssues,
  refineLine,
  swiftUiIssues,
  swiftUiTargetMessage,
  uiIssues,
  usesCustomProperties,
  usesElementApi,
  usesVisibility,
} from '@bake-native/compiler';
import { installWebFetch } from '../../core/src/web-fetch.js';
import { UI_SCOPE } from '@bake-native/compiler';

const usesDialogs = (p: any) => globalUsage([p]).bundles.has('dialogs');
const usesWebCrypto = (p: any) => globalUsage([p]).bundles.has('webCrypto');

test('native global syntax selects the same runtime bundle without matching shadowed names', () => {
  for (const [bundle, names] of Object.entries<string[]>(SUPPORT.globals.bundles)) {
    for (const name of names) {
      for (const source of [
        name,
        `typeof ${name}`,
        `globalThis.${name}`,
        `globalThis?.['${name}']`,
        `const { ${name}: value } = globalThis`,
        `let value; ({ ['${name}']: value } = globalThis)`,
        `'${name}' in globalThis`,
      ]) {
        const program = parseAst(source);
        assert.deepEqual([...globalUsage([program]).bundles], [bundle], source);
        assert.deepEqual(globalIssues(program), [], source);
      }
      const local = parseAst(`function f(globalThis, ${name}) { return [${name}, globalThis['${name}']] }`);
      const imported = parseAst(`import globalThis, { client as ${name} } from 'local'; [${name}, globalThis.${name}]`);
      for (const program of [local, imported]) {
        assert.equal(globalUsage([program]).bundles.size, 0, name);
        assert.deepEqual(globalIssues(program), [], name);
      }
    }
  }
});

test('the web fetch bundle installs exactly the declared globals beyond Hermes and runtime built-ins', () => {
  const g: any = {};
  installWebFetch(g, null);
  const installed = Object.getOwnPropertyNames(g).filter((name) => !name.startsWith('__'));
  const actual = installed.filter(
    (name) => !SUPPORT.globals.hermes.includes(name) && !SUPPORT.globals.runtime.includes(name),
  );
  assert.deepEqual(actual.sort(), [...SUPPORT.globals.bundles.webFetch].sort());
  const types = nativeGlobalsDts();
  for (const name of installed) assert.match(types, new RegExp(`declare (?:var|function) ${name}\\b`));
});

test('the native type definitions reject what native does not have', () => {
  const tsc = fileURLToPath(new URL('../../../node_modules/typescript/bin/tsc', import.meta.url));
  const types = new URL('../../../tests/fail-closed/types/', import.meta.url);
  const r = spawnSync(process.execPath, [tsc, '-p', fileURLToPath(types), '--pretty', 'false'], { encoding: 'utf8' });
  const lines = readFileSync(new URL('native.ts', types), 'utf8').split('\n');
  const want = lines.map((l, i) => (l.includes('// expect-error') ? i + 1 : 0)).filter(Boolean);
  const got = [...r.stdout.matchAll(/native\.ts\((\d+),\d+\): error/g)].map((m) => Number(m[1]));
  assert.deepEqual([...new Set(got)], want, r.stdout);
});

test('HTML remains unsupported even with custom view metadata', () => {
  for (const tag of ['div', 'span', 'table', 'fieldset', 'button', 'canvas']) {
    const issues = checkElement(
      tag,
      [
        ['data-bake-view', 'Demo'],
        ['customTypeId', '101'],
      ],
      [],
      'ios',
    );
    assert.deepEqual(
      issues.map((i) => i.id),
      ['element-' + tag],
    );
  }
});

// The compiler and engine check the same tag, attribute, and event cases.
test('markup cases shared with the engine', () => {
  const cases = JSON.parse(
    readFileSync(new URL('../../../tests/fail-closed/markup-cases.json', import.meta.url), 'utf8'),
  );
  for (const c of cases) {
    const ids = checkElement(c.tag, Object.entries(c.props ?? {}), c.handlers ?? [], c.target ?? 'windows').map(
      (i) => i.id,
    );
    assert.deepEqual(ids, c.ids, JSON.stringify(c));
  }
});

// The SwiftUI registry (the kinds list the Apple hosts' SUIKind is generated from) is exactly the
// set of swiftui-* elements @bake-native/octane/ui/swift-ui renders: none it renders fails the build, and
// the list names nothing it cannot render.
test('swiftui kinds are the elements @bake-native/octane/ui/swift-ui renders', () => {
  const support = JSON.parse(readFileSync(new URL('../../core/src/native-support.json', import.meta.url), 'utf8'));
  const kinds = support.elements.supported['swiftui-*'].kinds;
  const source = readFileSync(new URL('../../octane/src/swift-ui/index.tsrx', import.meta.url), 'utf8');
  const rendered = [...new Set([...source.matchAll(/<swiftui-([a-z]+)/g)].map((m) => m[1]))];
  assert.deepEqual([...kinds].sort(), rendered.sort());
  for (const k of kinds) assert.deepEqual(checkElement(`swiftui-${k}`, [], [], 'ios'), [], k);
  const [unknown] = checkElement('swiftui-carousel', [], [], 'ios');
  assert.equal(unknown.id, 'element-unknown');
  assert.match(unknown.message, /the SwiftUI host draws no such component/);
});

const free = (code) =>
  freeReferences(parseAst(code))
    .filter((r) => !r.guarded)
    .map((r) => (r.member ? `globalThis.${r.name}` : r.name));

test('row styles in local records reach only the consuming host slot', () => {
  const program = parseAst(`
    const plan = universalPlan('native', { kind: 'host', type: 'bake-container', bindings: [['style', 0]] });
    const List = defineUniversalComponent('native', function() {
      const rows = [{ layout: { bottom: '5px' } }];
      let entry = previous[0];
      if (changed) entry = { layout: { right: '2px', top: y }, unused: { filter: 'blur(3px)' } };
      rows.push(entry);
      entry = { layout: { neverRendered: 1 } };
      const discarded = [{ layout: { neverRendered: 1 } }];
      discarded.pop();
      universalFor(discarded, r => r.id, r => universalValue(plan, [r.layout]));
      { const rows = []; rows.push({ layout: { unknownProperty: 1 } }); }
      return universalFor(rows, r => r.id, r => universalValue(plan, [r.layout]));
    });
  `);
  assert.deepEqual(
    markupIssues(program, 'android').styles.map((s) => s.css),
    ['x { bottom: 5px }', 'x { right: 2px; top: var(--bake-computed) }'],
  );
});

test('row styles exclude nested function bodies and fields a later property can overwrite', () => {
  const program = parseAst(`
    const plan = universalPlan('native', { kind: 'host', type: 'bake-container', bindings: [['style', 0]] });
    const List = defineUniversalComponent('native', function() {
      const rows = [{ appearance: { left: '5px' }, unused: { shadowStyle: 1 } }];
      function never() {
        rows.push({ appearance: { unreachableStyle: 1 } });
        return universalFor(rows, r => r.id, r => universalValue(plan, [r.unused]));
      }
      rows.push({ appearance: { overwrittenBySpread: 1 }, ...extra });
      rows.push({ appearance: { overwrittenByKey: 1 }, [key]: value });
      rows.push({ ...extra, [key]: value, appearance: { bottom: '2px' } });
      return universalFor(rows, r => r.id, r => {
        const later = () => universalValue(plan, [r.unused]);
        return universalValue(plan, [r.appearance]);
      });
    });
  `);
  assert.deepEqual(
    markupIssues(program, 'android').styles.map((s) => s.css),
    ['x { left: 5px }', 'x { bottom: 2px }'],
  );
});

test('free references: declarations of every kind are not globals', () => {
  assert.deepEqual(
    free(`
    var a = 1; let b = 2; const { c, d: [e = f], ...g } = {}; function h(i, { j } = k, ...l) { return i + j + l + arguments; }
    class M { static n = 1; o() { return this; } } try {} catch ({ message }) { message; }
    for (const p of q) p; for (var r in s) r; label: for (;;) { break label; }
    const t = function u() { return u; }; (() => v)(); ({ w: x, y, [z]: 1 }); obj.prop; obj?.['k'];
    switch (1) { case 1: let sw = 1; sw; }
  `),
    ['f', 'k', 'q', 's', 'v', 'x', 'y', 'z', 'obj', 'obj'],
  );
});

test('free references: hoisting, shadowing, typeof and globalThis', () => {
  assert.deepEqual(free(`fn(); function fn() { return late; } var late;`), []);
  assert.deepEqual(free(`{ let document = 1; document; } document;`), ['document']);
  assert.deepEqual(free(`typeof window === 'undefined'`), []);
  assert.deepEqual(free(`globalThis.fetch ? 1 : 2; if (globalThis.navigator) {} globalThis.x = 1; globalThis.y?.z;`), [
    'globalThis',
    'globalThis',
    'globalThis',
    'globalThis',
  ]);
  assert.deepEqual(free(`globalThis.location.href`), ['globalThis', 'globalThis.location']);
  // A local alias its own block tests with typeof is a feature test; an untested one is not.
  assert.deepEqual(
    free(`try {} catch (e) { const report = globalThis.reportError; if (typeof report === 'function') report(e); }`),
    ['globalThis'],
  );
  assert.deepEqual(
    free(
      `function post(cb) { const scheduler = globalThis.scheduler; if (typeof scheduler?.postTask === 'function') scheduler.postTask(cb); }`,
    ),
    ['globalThis'],
  );
  assert.deepEqual(
    free(`function f(e) { const report = globalThis.reportError; report(e); } function g() { typeof report; }`),
    ['globalThis', 'globalThis.reportError'],
  );
});

test('global issues use the allow list', () => {
  const ids = (code) => globalIssues(parseAst(code)).map((i) => i.id);
  assert.deepEqual(
    ids(
      `setTimeout(() => console.log(new Map(), JSON.stringify([]), Promise.resolve(), performance.now(), performance.mark('a'), console.table([1]), new Float16Array(1), new Event('x'), new CustomEvent('y', { detail: 1 }), new EventTarget(), structuredClone({ a: 1 }), requestIdleCallback(() => {})), 0)`,
    ),
    [],
  );
  assert.deepEqual(
    ids(`document.title; document.body; new EventSource('/'); someThing; console.timeStamp('x'); __bakePost('x')`),
    ['global-document', 'global-EventSource', 'global-unknown', 'global-document-member', 'global-console'],
  );
  assert.deepEqual(ids(`fetch('/'); new WebSocket('wss://example.com')`), []);
  assert.deepEqual(ids(`const ok = typeof WebSocket === 'function' ? WebSocket : null; ok;`), []);
});

test('crypto: getRandomValues and randomUUID; crypto.subtle and other members fail the build', () => {
  const issues = (code) => globalIssues(parseAst(code));
  const ids = (code) => issues(code).map((i) => i.id);
  assert.deepEqual(
    ids(`crypto.randomUUID(); crypto.getRandomValues(new Uint8Array(4)); globalThis.crypto.randomUUID();`),
    [],
  );
  assert.deepEqual(ids(`crypto.subtle.digest('SHA-256', new Uint8Array(1)); globalThis.crypto.subtle; crypto.foo;`), [
    'global-crypto-subtle',
    'global-crypto-subtle',
    'global-crypto',
  ]);
  const [subtle] = issues(`crypto.subtle`);
  assert.match(subtle.message, /crypto\.subtle is not supported on native targets: there is no SubtleCrypto/);
  // A feature test reads undefined; a local named crypto is not the global.
  assert.deepEqual(ids(`if (typeof crypto.subtle === 'object') {} function f(crypto) { return crypto.subtle; }`), []);
  // The bundle includes web-crypto.js when it names crypto, read or guarded (as uuid libraries do).
  assert.equal(
    usesWebCrypto(parseAst(`typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : ''`)),
    true,
  );
  assert.equal(usesWebCrypto(parseAst(`const crypto = {}; crypto.randomUUID;`)), false);
});

test('confirm and prompt: awaited or returned; a sync use or .then fails the build (global-confirm-sync, global-dialog-then)', () => {
  const ids = (code) => globalIssues(parseAst(code)).map((i) => i.id);
  assert.deepEqual(
    ids(`async function f() { if (await confirm('a')) {} const ok = await (confirm('b')); await globalThis.confirm('c'); const name = await prompt('n', 'def'); await globalThis.prompt('m'); }
    Promise.resolve(confirm('d')).then((ok) => ok); Promise.resolve(prompt('p')).then((v) => v); function g() { return confirm('g'); } const h = () => confirm('h'); const p = () => prompt('q');`),
    [],
  );
  assert.deepEqual(
    ids(
      `if (confirm('a')) {} const ok = confirm('b'); !confirm('c'); confirm('d'); globalThis.confirm('e') && 1; Promise.all([confirm('f')]); const v = prompt('p'); if (prompt('q')) {} globalThis.prompt('r');`,
    ),
    Array(9).fill('global-confirm-sync'),
  );
  const [sync] = globalIssues(parseAst(`if (confirm('x')) {}`));
  assert.match(sync.message, /returns a Promise<boolean> on native targets.*if \(await confirm\(x\)\)/);
  const [promptSync] = globalIssues(parseAst(`const v = prompt('x');`));
  assert.equal(promptSync.id, 'global-confirm-sync');
  assert.match(promptSync.message, /returns a Promise<string \| null> on native targets.*await prompt\(x\)/);
  // .then on a dialog call throws on the web, where it returns the result itself.
  assert.deepEqual(
    ids(
      `confirm('a').then((ok) => ok); alert('b').then(() => {}); confirm?.('c').catch(() => {}); globalThis.alert('d').finally(() => {}); prompt('e').then((v) => v); globalThis.prompt('f').catch(() => {});`,
    ),
    Array(6).fill('global-dialog-then'),
  );
  const [then] = globalIssues(parseAst(`alert('x').then(() => {})`));
  assert.match(
    then.message,
    /throws on the web, where alert\(\) returns undefined.*Promise\.resolve\(alert\(x\)\)\.then/,
  );
  const [promptThen] = globalIssues(parseAst(`prompt('x').then(() => {})`));
  assert.match(
    promptThen.message,
    /throws on the web, where prompt\(\) returns a string or null.*Promise\.resolve\(prompt\(x\)\)\.then/,
  );
  // A local confirm / prompt is not the global; dead branches are skipped.
  assert.deepEqual(
    ids(
      `function f(confirm, prompt) { if (confirm()) {} const x = prompt(); } function universalIf() {} var W = false; universalIf(W, () => confirm('x') ? prompt('y') : 2);`,
    ),
    [],
  );
  // alert is allowed bare or awaited; prompt is allowed awaited.
  assert.deepEqual(ids(`alert('a'); async function f() { await alert('b'); await prompt('c'); }`), []);
  assert.equal(usesDialogs(parseAst(`typeof alert === 'function' && alert('x')`)), true);
  assert.equal(usesDialogs(parseAst(`async function f() { await prompt('x'); }`)), true);
  assert.equal(usesDialogs(parseAst(`globalThis.prompt('x')`)), true);
  assert.equal(
    usesDialogs(parseAst(`window.confirm`)),
    false,
    'bake build rewrites window.confirm to globalThis.confirm first',
  );
  assert.equal(usesDialogs(parseAst(`globalThis.confirm('x')`)), true);
  assert.equal(usesDialogs(parseAst(`const alert = () => {}; const prompt = () => {}; alert(); prompt();`)), false);
});

test('native viewport reads and writes direct callers to explicit keyboard APIs', () => {
  for (const source of [
    'visualViewport.height',
    'typeof visualViewport',
    'window.visualViewport.height',
    'window["visualViewport"]',
    'globalThis.visualViewport?.width',
    'globalThis.visualViewport = {}',
    'const { visualViewport: viewport } = globalThis',
  ]) {
    const [error] = globalIssues(parseAst(source));
    assert.equal(error?.id, 'global-visualViewport', source);
    assert.match(error.message, /useKeyboardFrame.*KeyboardController.*KeyboardAvoidingView.*KeyboardAwareScrollView/);
  }
  assert.deepEqual(globalIssues(parseAst('function size(visualViewport) { return visualViewport.height }')), []);
});

test('document events: visibilitychange; other document events fail (document-event)', () => {
  // As bake build rewrites them (document.visibilityState -> globalThis.__bakeDocument.visibilityState, ...).
  const ids = (code) => globalIssues(parseAst(code)).map((i) => i.id);
  const doc = 'globalThis.__bakeDocument';
  assert.deepEqual(
    ids(
      `${doc}.visibilityState; ${doc}.hidden; const f = () => {}; ${doc}.addEventListener('visibilitychange', f); ${doc}.removeEventListener('visibilitychange', f, true);
      `,
    ),
    [],
  );
  // Every other type, the other pointer events and the ones published Radix also listens for.
  assert.deepEqual(
    ids(
      [
        'pointerdown',
        'click',
        'keydown',
        'pointerup',
        'pointermove',
        'focusin',
        'mousedown',
        'touchstart',
        'pointerDown',
      ]
        .map((t) => `${doc}.addEventListener('${t}', () => {});`)
        .join('') + `${doc}.removeEventListener(\`keydown\`, () => {});`,
    ),
    Array(10).fill('document-event'),
  );
  const [e] = globalIssues(parseAst(`${doc}.addEventListener('click', () => {})`));
  assert.match(
    e.message,
    /document\.addEventListener\('click'\) is not supported on native targets: the native document dispatches only 'visibilitychange'.*onPressOutside.*onRequestClose/,
  );
  // A type the build cannot read is checked when it runs (visibility.js); dead branches are skipped.
  assert.deepEqual(
    ids(
      `const t = 'x'; ${doc}.addEventListener(t, () => {}); function universalIf() {} var W = false; universalIf(W, () => ${doc}.addEventListener('click', () => {}));`,
    ),
    [],
  );
  // Other document members stay errors.
  assert.deepEqual(ids(`document.title`), ['global-document']);
  assert.equal(usesVisibility(parseAst(`${doc}.hidden`)), true);
  assert.equal(usesVisibility(parseAst(`document.hidden`)), false, 'bake build rewrites document.hidden first');
});

test('a bare alert() with more code after it in the block is a warning (global-alert-unawaited)', () => {
  const ids = (code) => dialogWarnings(parseAst(code)).map((i) => i.id);
  // The last statement of its block, awaited, chained or returned: no warning.
  assert.deepEqual(
    ids(`function a() { alert('x'); } function b() { save(); alert('x'); return; } async function c() { await alert('x'); next(); }
    Promise.resolve(alert('x')).then(next); function d() { return alert('x'); } switch (k) { case 1: alert('x'); break; } const e = () => alert('x');`),
    [],
  );
  assert.deepEqual(
    ids(
      `function a() { alert('x'); next(); } async function b() { globalThis.alert('x'); return 1; } switch (k) { case 1: alert('y'); next(); }`,
    ),
    Array(3).fill('global-alert-unawaited'),
  );
  const [w] = dialogWarnings(parseAst(`alert('x'); next();`));
  assert.match(w.message, /does not block on native targets.*await alert\(x\)/);
  assert.deepEqual(ids(`function universalIf() {} var W = false; universalIf(W, () => { alert('x'); next(); });`), []);
});

test('dead template branches are skipped', () => {
  const code = `function universalIf() {} var live = 1; var WEB = false; var T = "windows" === "web";
    universalIf(WEB, () => document.title, () => 1);
    universalIf(!T, () => 2, () => window.x);
    universalIf(live, () => navigator.x);`;
  const program = parseAst(code);
  assert.equal(deadBranches(program).size, 2);
  assert.deepEqual(
    globalIssues(program).map((i) => i.id),
    ['global-navigator'],
  );
  assert.deepEqual(deadBranches(parseAst(`var W = false; W = true; universalIf(W, () => 1)`)).size, 0);
  // CJS HMR chunks invoke imported helpers through member and sequence expressions.
  const cjs = parseAst(`const octane = { universalIf() {} }; const WEB = "ios" === "web";
    octane.universalIf(WEB, () => document.title, () => 1);
    (0, octane.universalIf)(WEB, () => window.x, () => 2);`);
  assert.equal(deadBranches(cjs).size, 2);
  assert.deepEqual(globalIssues(cjs), []);
});

test('markup in host plans, with dead plans and component props skipped', () => {
  const code = `
    const P0 = universalPlan('native', { kind: 'host', type: 'bake-container', props: { title: 'x' }, bindings: [['onPointerRawUpdate', 0], ['style', 1]], children: [{ kind: 'host', type: 'picture' }] });
    const P1 = universalPlan('native', { kind: 'host', type: 'video' });
    const P2 = universalPlan('native', { kind: 'host', type: 'bake-text', propsSlot: 0 });
    function App() {
      universalComponent('native', Comp, universalProps([['set', 'title', 'component prop is fine']]));
      universalComponent('native', 'canvas', universalProps([['set', 'width', 320]]));
      universalComponent('native', 'iframe', universalProps([]));
      universalValue(P2, [universalProps([['set', 'dir', 'rtl'], ['spread', rest]])]);
      return universalValue(P0, [() => 1, { position: 'sticky', zIndex: 2, color: someColor }]);
    }`;
  const { issues, styles } = markupIssues(parseAst(code), 'windows');
  assert.deepEqual(issues.map((i) => i.id).sort(), [
    'attribute-title',
    'element-canvas',
    'element-iframe',
    'element-picture',
    'event-onPointer',
    'markup-spread',
  ]);
  const iosTarget = markupIssues(
    parseAst(
      `const P = universalPlan('native', { kind: 'host', type: 'bake-container', bindings: [['onWheel', 0]] }); function App() { return universalValue(P, []); }`,
    ),
    'ios',
  );
  assert.deepEqual(
    iosTarget.issues.map((i) => i.id),
    ['event-target'],
  );
  assert.deepEqual(
    styles.map((s) => s.css),
    ['x { position: sticky; z-index: 2; color: var(--bake-computed) }'],
  );
});

test('bake-allow covers one line', () => {
  const text = [
    'a',
    '<div title="x" /> // bake-allow attribute-title',
    '// bake-allow event-onPointer',
    '<div onPointerMove />',
    '<b />',
    '.x { z-index: 1 } /* bake-allow css-z-index css-order */',
  ].join('\n');
  assert.equal(allowed(text, 2, 'attribute-title'), true);
  assert.equal(allowed(text, 4, 'event-onPointer'), true);
  assert.equal(allowed(text, 5, 'event-onPointer'), false);
  assert.equal(allowed(text, 2, 'attribute-value-target'), false);
  assert.equal(allowed(text, 6, 'css-order'), true);
});

test('refineLine finds the element and attribute in the source', () => {
  const src = ['<main>', '  <p>a</p>', '  <p', '    onClick={() => x > 1}', '    title="t">b</p>', '</main>'].join(
    '\n',
  );
  assert.equal(refineLine(src, 1, { id: 'element-p', tag: 'p', nth: 1, subject: 'p' }), 3);
  assert.equal(refineLine(src, 1, { id: 'attribute-title', tag: 'p', nth: 1, subject: 'title' }), 5);
  assert.equal(refineLine(src, 1, { id: 'attribute-title', tag: 'p', nth: 0, subject: 'title' }), 2);
});

test('Header item icons outside header-icons.json fail where there are no SF Symbols', () => {
  const bad = (code, target = 'windows') => headerIconIssues(parseAst(code), target).map((i) => i.subject);
  // Native bundle shape (component props) and the web's props object.
  assert.deepEqual(
    bad(
      `c("native", H, p([["set", "rightItems", [{ id: "a", systemImage: "sparkles" }, { id: "b", systemImage: "plus" }]]]))`,
    ),
    ['sparkles'],
  );
  assert.deepEqual(bad(`zo(t, 1, kf, { leftItems: [{ id: "x", systemImage: "wand" }] })`, 'web'), ['wand']);
  // Through conditionals, consts in scope and spreads; a parameter or a computed name is unknown.
  assert.deepEqual(
    bad(`function A(q) { const r = q ? { systemImage: "bolt" } : { systemImage: q.on ? "star.fill" : "flame" };
    const more = [r]; return c("native", H, p([["set", "rightItems", [...more, { systemImage: q.icon }, { systemImage: \`gift\` }]]])); }`),
    ['bolt', 'flame', 'gift'],
  );
  assert.deepEqual(bad(`function A(items) { return c("native", H, p([["set", "leftItems", items]])); }`), []);
  // iOS draws every SF Symbol; macOS uses shared CSS header icons; a dead template branch is not checked.
  assert.deepEqual(bad(`({ rightItems: [{ systemImage: "sparkles" }] })`, 'ios'), []);
  assert.deepEqual(bad(`({ rightItems: [{ systemImage: "sparkles" }] })`, 'mac'), ['sparkles']);
  assert.deepEqual(
    bad(`const W = false; universalIf(W, () => ({ rightItems: [{ systemImage: "sparkles" }] }), null)`),
    [],
  );
  // Other props named systemImage (tab bars, SwiftUI) are not header items.
  assert.deepEqual(bad(`({ tabs: [{ systemImage: "sparkles" }], systemImage: "sparkles" })`), []);
  const [i] = headerIconIssues(parseAst(`({ rightItems: [{ systemImage: "sparkles" }] })`), 'android');
  assert.equal(i.id, 'header-icon');
  assert.ok(i.message.includes('@bake-native/core/host (header-icons.json)'));
  assert.match(i.message, /not supported on android: .+\(header-icon\)\.$/);
});

test('header-icons.json: every icon has Material geometry and a Segoe Fluent Icons glyph', () => {
  for (const [name, icon] of Object.entries(HEADER_ICONS)) {
    assert.match(name, /^[a-z0-9]+(\.[a-z0-9]+)*$/, name);
    assert.match(icon.path, /^M[\d\s.,MmLlHhVvCcSsQqTtAaZz-]+$/, name);
    assert.match(icon.segoe, /^E[0-9A-F]{3}$|^F[0-9A-F]{3}$/, name);
  }
});

// @bake-native/octane/ui v0.1 scope (ui/scope.js): what an app may import and pass, on every target.
const ui = (src) =>
  uiIssues(src, UI_SCOPE).map((i) => `${i.id}:${i.subject}@${src.slice(0, i.index).split('\n').length}`);

test('@bake-native/octane/ui: components and props outside v0.1 fail, the v0.1 set passes', () => {
  assert.deepEqual(
    ui(`import { Host, Column, Row, Spacer, Text, Button, Switch, Checkbox, Slider, Picker, PickerItem, TextInput, BottomSheet, Header, TabBar, TAB_ICONS } from '@bake-native/octane/ui';
<Host matchContents colorScheme="light"><Column spacing={8} alignment="center"><Row alignment={'end'}>
<Text textStyle={{ fontSize: 17 }} numberOfLines={1}>a > b</Text><Spacer flexible /><Button label="x" variant="text" onPress={() => { if (a > b) f({ x: 1 }); }} />
<Switch value label="s" onValueChange={(v) => set(v)} /><Checkbox value={false} /><Slider value={1} min={0} max={2} step={1} />
<Picker selectedValue="a" appearance="wheel"><Picker.Item label="A" value="a" /><PickerItem label="B" value="b" key="b" /></Picker>
<TextInput value={t} onChangeText={set} secureTextEntry inputMode="email" /></Row></Column></Host>
<BottomSheet isPresented={open} onIsPresentedChange={setOpen} accessibilityLabel="Edit"><TextInput /></BottomSheet>
<Header title="T" /><TabBar tabs={[]} minimizeBehavior="never" />`),
    [],
  );
  assert.deepEqual(
    ui(`import { Host, List as L, BottomSheet } from '@bake-native/octane/ui';
import Default from '@bake-native/octane/ui';
<Host><L /><Host modifiers={[]} onAppear={f} /><BottomSheet snapPoints={[0, 1]} /></Host>`),
    [
      'ui-component:List@1',
      'ui-component:default@2',
      'ui-component:List@3',
      'ui-prop:modifiers@3',
      'ui-prop:onAppear@3',
      'ui-prop:snapPoints@3',
    ],
  );
});

test('@bake-native/octane/ui: namespaces, literal values, spreads; comments, other modules and swift-ui ignored', () => {
  assert.deepEqual(
    ui(`import * as UI from "@bake-native/octane/ui";
import { Button } from '@bake-native/octane/ui/swift-ui';
// <UI.Button bogus />
/* <UI.List /> */
<UI.Button variant="ghost" />
<UI.Column alignment={'stretch'} {...rest} />
<UI.ScrollView />
<Button anything="goes" />
<UI.Picker><UI.Picker.Item label="a" value={1} title="t" /></UI.Picker>`),
    [
      'ui-prop-value:variant@5',
      'ui-prop-value:alignment@6',
      'ui-spread:spread@6',
      'ui-component:ScrollView@7',
      'ui-prop:title@9',
    ],
  );
  assert.deepEqual(ui(`import { Host } from '@bake-native/octane/ui/swift-ui';\n<Host anything />`), []);
  assert.deepEqual(ui(`<Host anything />`), []);
});

test('@bake-native/octane/ui: the editable alternative names the props that exist', () => {
  assert.match(
    UI_SCOPE.UI_PROPS_LATER.editable,
    /Button, Switch, Checkbox and Slider take `disabled`, Picker takes `enabled`/,
  );
  assert.ok(!/disabled controls are not in/.test(UI_SCOPE.UI_PROPS_LATER.editable));
});

test('@bake-native/octane/ui on iOS / macOS: style below a Host takes the keys SwiftUI draws, lengths in px', () => {
  const src = `import { Host, Column, Text, Button } from '@bake-native/octane/ui';
<Host style={{ boxShadow: 'none', padding: '1em' }}>
<Column style={{ padding: '8px 12px', paddingTop: 4, maxWidth: '300px', opacity: 0.5, backgroundColor: c, borderRadius: 8 }}>
<Text style={{ margin: 4, width: '50%', 'height': 20, ...more }}>a</Text>
<Button label="b" style={s} />
</Column></Host>`;
  const at = (t) =>
    uiIssues(src, UI_SCOPE, t).map((i) => `${i.id}:${i.subject}@${src.slice(0, i.index).split('\n').length}`);
  const issues = ['ui-style:margin@4', 'ui-style:width@4', 'ui-style:spread@4', 'ui-style:style@5'];
  assert.deepEqual(at('ios'), issues);
  assert.deepEqual(at('mac'), issues);
  for (const t of ['web', 'windows', 'android']) assert.deepEqual(at(t), [], t);
  assert.match(
    uiIssues(src, UI_SCOPE, 'ios')[0].message,
    /^`style` key `margin` on `<Text>` is not drawn on ios: .*padding.*borderRadius.*Instead: .*\(ui-style\)\.$/,
  );
});

test('@bake-native/octane/ui/swift-ui: named and namespace imports, Host ignoreSafeArea fails on every target', () => {
  const src = `import { Host as H, Text } from '@bake-native/octane/ui/swift-ui';
import * as S from "@bake-native/octane/ui/swift-ui";
import type { X } from '@bake-native/octane/ui/swift-ui';
// <H ignoreSafeArea />
<H matchContents onLayout={() => a > b} ignoreSafeArea="all"><Text>hi</Text></H>
<S.Host ignoreSafeArea />
<Text ignoreSafeArea />`;
  const r = swiftUiIssues(src, UI_SCOPE);
  const line = (i) => src.slice(0, i).split('\n').length;
  assert.deepEqual(
    r.imports.map((i) => `${i.module}@${line(i.index)}`),
    ['@bake-native/octane/ui/swift-ui@1', '@bake-native/octane/ui/swift-ui@2'],
  );
  assert.deepEqual(
    r.issues.map((i) => `${i.id}:${i.subject}@${line(i.index)}`),
    ['ui-swift-ui-prop:ignoreSafeArea@5', 'ui-swift-ui-prop:ignoreSafeArea@6'],
  );
  assert.match(r.issues[0].message, /ignoresSafeArea\(\) modifier.*\(ui-swift-ui-prop\)\.$/);
  // uiIssues (run on every target, web included) reports it too.
  assert.deepEqual(
    uiIssues(`import { Host } from '@bake-native/octane/ui/swift-ui';\n<Host ignoreSafeArea />`, UI_SCOPE).map(
      (i) => i.id,
    ),
    ['ui-swift-ui-prop'],
  );
  assert.match(
    swiftUiTargetMessage('@bake-native/octane/ui/swift-ui', 'android', UI_SCOPE, 'Host'),
    /^`<Host>` of `@bake-native\/octane\/ui\/swift-ui` is not supported on android: SwiftUI components are drawn only on ios and mac .*Instead: the Universal components of `@bake-native\/octane\/ui`.*BAKE_TARGET.*\(ui-swift-ui-target\)\.$/,
  );
});

test('component declarations and their live reads (dead template branches and unreached components skipped)', () => {
  const program = parseAst(`(function () {
const Host = defineUniversalComponent('native', function Host() {});
const plan = universalPlan('native', {});
const App = defineUniversalComponent('native', function App() {
  universalIf(false, () => universalComponent('native', Host, []), () => null);
  universalIf(true, () => universalComponent('native', Other, []), () => null);
});
const Shown = defineUniversalComponent('native', function Shown() { return universalComponent('native', Host, []); });
const o = { Host: 1 }; o.Host;
mount(Shown);
})();`);
  assert.deepEqual(
    componentDeclarations(program).map((d) => d.name),
    ['Host', 'App', 'Shown'],
  );
  assert.deepEqual(liveReferences(program, new Set(['Host'])).length, 1);
});

test('element APIs go into a bundle only when it names one', () => {
  const uses = (code) => usesElementApi(parseAst(code));
  assert.equal(uses('ref.current.focus()'), true);
  assert.equal(uses('const r = el.getBoundingClientRect(); r.width'), true);
  assert.equal(uses('getComputedStyle(el).animationName'), true);
  assert.equal(uses('globalThis.__bakeActiveElement()'), true);
  assert.equal(uses('node.addEventListener("animationend", f)'), true);
  // Not an element API: computed members, other names, a local getComputedStyle.
  assert.equal(uses('el["focus"](); const ownerDocument = c.ownerDocument;'), false);
  assert.equal(uses('function getComputedStyle() {} getComputedStyle()'), false);
});

test('removed HTML overlay APIs point to controlled layers and BackHandler', () => {
  for (const name of ['popover', 'popovertarget', 'popoverTarget']) {
    const [finding] = checkElement('bake-container', [[name, 'menu']], []);
    assert.match(finding.message, /<Overlay/);
  }
  const [watcher] = globalIssues(parseAst('new CloseWatcher()'));
  assert.match(watcher.message, /BackHandler/);
  const [modal] = globalIssues(parseAst('__bakeActiveElement().showModal()'));
  assert.match(modal.message, /<Modal/);
  const [lock] = globalIssues(parseAst("document.body.style.overflow = 'hidden'"));
  assert.equal(lock.id, 'global-document-member');
  assert.match(lock.message, /<View>\/<view>.*Appearance/);
});

test('getComputedStyle properties native elements do not answer are build errors', () => {
  const ids = (code) =>
    globalIssues(parseAst(code))
      .filter((i) => i.id === 'element-computed-style')
      .map((i) => i.id + ':' + i.subject);
  assert.deepEqual(
    ids('getComputedStyle(el).animationName; getComputedStyle(el).getPropertyValue("transition-duration")'),
    [],
  );
  assert.deepEqual(ids('getComputedStyle(el).color'), ['element-computed-style:color']);
  assert.deepEqual(ids('const cs = getComputedStyle(el); cs.display; cs.fontSize; cs.getPropertyValue("margin-top")'), [
    'element-computed-style:fontSize',
    'element-computed-style:marginTop',
  ]);
  // A dynamic name is the handle's to refuse at run time; a local function is not the global.
  assert.deepEqual(ids('getComputedStyle(el)[name]; function f(getComputedStyle) { getComputedStyle(x).color }'), []);
  // Custom properties are answered, as written (case-sensitive).
  assert.deepEqual(
    ids(
      'const cs = getComputedStyle(el); cs.getPropertyValue("--safe-top"); getComputedStyle(el).getPropertyValue("--Gap")',
    ),
    [],
  );
  // document.documentElement and document.body fail closed directly on native targets.
  const pageErrors = globalIssues(
    parseAst('getComputedStyle(document.documentElement).getPropertyValue("--a"); getComputedStyle(document.body)'),
  ).filter((i) => i.id === 'global-document-member');
  assert.deepEqual(
    pageErrors.map((i) => i.subject),
    ['document.documentElement', 'document.body'],
  );
  assert.match(pageErrors[0].message, /<View>\/<view>.*Appearance/);
});

test('a custom property read requires a runtime that answers them', () => {
  const uses = (code) => usesCustomProperties(parseAst(code));
  assert.equal(uses('getComputedStyle(el).getPropertyValue("--safe-top")'), true);
  assert.equal(uses('const cs = getComputedStyle(el); parseFloat(cs.getPropertyValue("--sab"))'), true);
  assert.equal(uses('getComputedStyle(el).getPropertyValue("padding-top"); getComputedStyle(el).opacity'), false);
  assert.equal(
    uses('const cs = getComputedStyle(el); ["top", "left"].map((s) => cs.getPropertyValue("--safe-" + s))'),
    true,
  );
  assert.equal(uses('getComputedStyle(el).getPropertyValue(`--${name}`)'), true);
  assert.equal(uses('getComputedStyle(el).getPropertyValue(name)'), false);
  assert.equal(uses('style.getPropertyValue("--x")'), false);
});

test('host.emit is removed: a build error naming the replacement', () => {
  const issues = hostEmitIssues(
    "host.on('x', f);\n  host.emit('ready', {});\n// host.emit in a comment\nconst s = 'host.emit';\nhost?.emit('y');",
  );
  assert.deepEqual(
    issues.map((i) => [i.id, i.line, i.column]),
    [
      ['host-emit', 2, 3],
      ['host-emit', 5, 1],
    ],
  );
  assert.match(issues[0].message, /native module the screen registers/);
  // A large single-line string literal (e.g. bundled WebView HTML) must not overflow the regex stack.
  const large = `const html = "${'a\\n'.repeat(200_000)}";\nhost.emit('z');`;
  assert.deepEqual(
    hostEmitIssues(large).map((i) => [i.id, i.line, i.column]),
    [['host-emit', 2, 1]],
  );
});

function makePageElementFixture() {
  const repo = fileURLToPath(new URL('../../..', import.meta.url));
  const root = mkdtempSync(join(tmpdir(), 'bake-page-el-web-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'node_modules/@bake-native'), { recursive: true });
  for (const dep of ['@bake-native/react', '@bake-native/core', 'react', 'react-dom', 'vite']) {
    symlinkSync(join(repo, 'node_modules', dep), join(root, 'node_modules', dep), 'junction');
  }
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'page-el-web-fixture',
      private: true,
      type: 'module',
      dependencies: { '@bake-native/react': '*', react: '*', 'react-dom': '*', vite: '*' },
    }),
  );
  return { root, bin: join(repo, 'packages/cli/dist/bake.js') };
}

// Two CLI starts that share no work, a web build and an iOS check: 5 s and 7 s alone on a PC. In CI, beside
// other stages, both took 29 to 45 s in six runs and 66 s in a seventh, past the default limit of 60 s.
test('document.documentElement and document.body pass in *.web.* files and BAKE_TARGET === "web" branches', () => {
  const { root, bin } = makePageElementFixture();
  writeFileSync(
    join(root, 'src/theme.web.ts'),
    `export function applyTheme(dark: boolean) {
  document.documentElement.classList.toggle('dark', dark);
  document.body.dataset.theme = dark ? 'dark' : 'light';
}
`,
  );
  writeFileSync(join(root, 'src/theme.native.ts'), `export function applyTheme(_dark: boolean) {}\n`);
  writeFileSync(
    join(root, 'src/App.tsx'),
    `import { Text, View } from '@bake-native/react';
import { applyTheme } from './theme';
export default function App() {
  const onPress = () => {
    applyTheme(true);
    if (import.meta.env.BAKE_TARGET === 'web') {
      document.documentElement.classList.add('dark');
      document.body.style.overflow = 'hidden';
    }
  };
  return <View className="dark" onClick={onPress}><Text>Theme</Text></View>;
}
`,
  );

  const webBuild = spawnSync(process.execPath, [bin, 'build', '--root', root, '--target', 'web', '--json'], {
    encoding: 'utf8',
  });
  assert.equal(webBuild.status, 0, webBuild.stdout + webBuild.stderr);
  assert.equal(JSON.parse(webBuild.stdout).targets.web.ok, true);

  const iosClean = spawnSync(process.execPath, [bin, 'check', '--root', root, '--target', 'ios', '--json'], {
    encoding: 'utf8',
  });
  assert.equal(iosClean.status, 0, iosClean.stdout + iosClean.stderr);
  assert.equal(JSON.parse(iosClean.stdout).targets.ios.ok, true);
}, 120_000);

test('unguarded, typeof-guarded, and dynamic documentElement/body accesses fail closed on native check', () => {
  const { root, bin } = makePageElementFixture();
  writeFileSync(
    join(root, 'src/App.tsx'),
    `import { Text, View } from '@bake-native/react';
export default function App() {
  const key = Math.random() > 0.5 ? 'documentElement' : 'body';
  const onPress = () => {
    document.documentElement.classList.add('dark');
    if (typeof document !== 'undefined') {
      document.body.style.backgroundColor = '#000';
    }
    (document as any)[key].className = 'dark';
  };
  return <View onClick={onPress}><Text>Theme</Text></View>;
}
`,
  );
  const iosFail = spawnSync(process.execPath, [bin, 'check', '--root', root, '--target', 'ios', '--json'], {
    encoding: 'utf8',
  });
  assert.equal(iosFail.status, 1, iosFail.stdout + iosFail.stderr);
  const report = JSON.parse(iosFail.stdout).targets.ios;
  assert.equal(report.ok, false);
  assert.equal(report.errors.length, 3);
  for (const err of report.errors) {
    assert.equal(err.id, 'global-document-member');
    assert.match(err.message, /<View>\/<view>.*Appearance/);
  }
});
