import assert from 'node:assert/strict';
import { createServer, transformWithOxc } from 'vite';
import { test, vi, onTestFinished } from 'vitest';
import { parseSync, SUPPORT } from 'bake-native/compiler';
import { hostCalls } from './host-calls.ts';
import { cases } from '../test/intrinsic-cases.ts';
import { lowerViews } from './intrinsics.ts';

const file = 'App.tsx';
async function compile(source: string, target = 'ios', development = false) {
  const lowered = lowerViews(source, file, target)?.code ?? source;
  const { code } = await transformWithOxc(lowered, file, { jsx: { runtime: 'automatic', development } });
  const post = hostCalls(target !== 'web').transform.handler;
  return post.call({ parse: (js: string) => parseSync('app.js', js).program }, code, file)?.code ?? code;
}

for (const development of [false, true]) {
  test('spread then key preserves the inner fallback and the outer host fast path, dev=' + development, async () => {
    const code = await compile('export const App = p => <view><view {...p} key="k"/></view>', 'ios', development);
    const explicit = await compile(
      '/** @jsxImportSource @bake-native/react */\nexport const App = () => <view/>',
      'ios',
      development,
    );
    const runtime = development ? '@bake-native/react/jsx-dev-runtime' : '@bake-native/react/jsx-runtime';
    assert.ok(code.includes(runtime) && explicit.includes(runtime));
    assert.match(code, /from "react"/);
    assert.match(code, /"bake-container", .*\$\$bakeAsWritten/);
    assert.match(code, /_createElement\(\w+, \{\s*\.\.\.p,\s*key: "k"/);
    if (development) assert.match(code, /_jsxDEV\([\s\S]*__source:[\s\S]*this\);/);
  });
}
test('every canonical tag lowers like its component, including refs, spreads and dynamic pressables', async () => {
  assert.deepEqual(
    cases.map(([tag]) => tag),
    SUPPORT.elements.authoring,
  );
  for (const [tag, component, props] of [
    ...cases,
    ['view', 'View', ' ref={p.ref}'],
    ['view', 'View', ' {...p}'],
    ['pressable', 'Pressable', ' style={p.style}'],
  ]) {
    const lower = await compile(`export const App = p => <${tag}${props}/>`);
    const upper = await compile(
      `import { ${component} } from '@bake-native/react'; export const App = p => <${component}${props}/>`,
    );
    assert.equal(lower, upper, tag + props);
  }
  assert.match(await compile('export const App = () => <svg><g><title>Hi</title></g></svg>'), /"title"/);
});

test('lowering adds no line, so an error keeps the line of the source', () => {
  const source = 'const a = 1;\nexport const App = () => (\n  <view>\n    <text>hi</text>\n  </view>\n);\n';
  const { code } = lowerViews(source, file, 'ios')!;
  assert.equal(code.split('\n').length, source.split('\n').length);
  assert.equal(
    code.split('\n').findIndex((line) => line.includes('>hi<')),
    3,
  );
});

for (const target of ['ios', 'web']) {
  test(target + ' rejects ambiguous SVG text, HTML input types and literal React factories', () => {
    const reject = (source: string, message: string) =>
      assert.throws(() => lowerViews(source, file, target), { message: file + ':1: ' + message });
    const svgText =
      '<text> inside <svg> is not supported: SVG text is not drawn. Instead: place `Text` over the SVG, e.g. `<Text style={{ position: "absolute" }}>Label</Text>` (element-text).';
    reject('<svg><g><text/></g></svg>', svgText);
    reject("import { Svg as Icon } from '@bake-native/react'; <Icon><text/></Icon>", svgText);
    reject('<input type="checkbox"/>', 'type=checkbox unsupported -> <switch value onValueChange>');
    assert.throws(() => lowerViews('<svg-text/>', file, target), /element-text/);
    assert.throws(() => lowerViews('<path/>', file, target), /requires an enclosing/);
    for (const [tag, component] of cases) {
      const message = `Use JSX <${tag}> or <${component}> instead of createElement('${tag}').`;
      reject(`React.createElement('${tag}')`, message);
      reject(`createElement('${tag}')`, message);
      reject(`import React from 'react'; React.createElement('${tag}')`, message);
      reject(`import {createElement as h} from 'react'; h('${tag}', {})`, message);
    }
    assert.equal(lowerViews('<div><input type="checkbox"/></div>', 'App.web.tsx', target), null);
    assert.equal(lowerViews("function make(createElement) { return createElement('input') }", file, target), null);
    assert.equal(lowerViews("document.createElement('input')", file, target), null);
  });
}

test('warnings respect aliases, generic lists and shadowed imports', () => {
  const warnings: string[] = [];
  const code = `import {View as Box, List, Pressable} from '@bake-native/react';
    const Child = (Pressable) => <Pressable/>;
    export const App = (View) => <><Box/><Box/><List<string> data={[]}/><view/><View/></>`;
  const result = lowerViews(code, file, 'ios', false, { warn: (message) => warnings.push(message) });
  assert.deepEqual(warnings, ['App.tsx:3: prefer <view> to <Box>.']);
  assert.ok(result?.code.includes('View as BakeView'));
  assert.equal(lowerViews(code, file, 'ios', false, null), null);
});

test('Pressable static display check warns on block/inline-block and ignores allowed values and View', () => {
  const warnings: string[] = [];
  const code = `import { Pressable, View } from '@bake-native/react';
    export const App = () => (
      <view>
        <pressable style={{ display: 'block' }} />
        <Pressable style={{ display: 'inline-block' }} />
        <pressable style={({ pressed }) => ({ display: pressed ? 'flow-root' : 'flex' })} />
        <pressable style={{ display: 'flex' }} />
        <pressable style={{ display: 'inline-flex' }} />
        <pressable style={{ display: 'grid' }} />
        <pressable style={{ display: 'inline-grid' }} />
        <pressable style={{ display: 'none' }} />
        <pressable style={{ display: 'contents' }} />
        <View style={{ display: 'block' }} />
        <view style={{ display: 'inline-block' }} />
      </view>
    );`;
  lowerViews(code, file, 'web', true, { warn: (message) => warnings.push(message) });
  const displayWarnings = warnings.filter((w) => w.includes('display:'));
  assert.equal(displayWarnings.length, 3);
  assert.match(
    displayWarnings[0],
    /App\.tsx:4:.*display: "block".*display: flex \(or inline-flex\).*alignItems.*justifyContent/,
  );
  assert.match(
    displayWarnings[1],
    /App\.tsx:5:.*display: "inline-block".*display: flex \(or inline-flex\).*alignItems.*justifyContent/,
  );
  assert.match(
    displayWarnings[2],
    /App\.tsx:6:.*display: "flow-root".*display: flex \(or inline-flex\).*alignItems.*justifyContent/,
  );
});

// A web app that takes only a helper such as `dir` from the root would get React with it
// (tests/fail-closed/app-rules.test.ts builds one).
test('the package root exports no name of React', async () => {
  const [root, react] = await Promise.all([import('@bake-native/react'), import('react')]);
  assert.deepEqual(
    Object.keys(root).filter((name) => Object.hasOwn(react, name)),
    [],
  );
});

test('the development server of the web takes createElement from react', async () => {
  const id = import.meta.dirname.replaceAll('\\', '/') + '/key-after-spread.tsx';
  const source = lowerViews('export const App = p => <view><view {...p} key="k"/></view>', id, 'web')!.code;
  const server = await createServer({
    configFile: false,
    logLevel: 'silent',
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: [
      { name: 'app', resolveId: (name) => (name === id ? id : null), load: (name) => (name === id ? source : null) },
      hostCalls(false),
    ],
  });
  try {
    const { code } = (await server.transformRequest(id))!;
    // Vite writes the path of the file. The package root of BakeNative has no createElement.
    assert.match(code, /import \{ createElement as _createElement \} from "[^"]*\/node_modules\/react\/index\.js"/);
  } finally {
    await server.close();
  }
});

async function loadApp(code: string) {
  const resolved = code.replace(/from "([^"]+)"/g, (_, specifier) => 'from "' + import.meta.resolve(specifier) + '"');
  return (await import('data:text/javascript;base64,' + Buffer.from(resolved).toString('base64'))).App;
}

test('react-dom renders the primitives as browser elements', async () => {
  vi.stubGlobal('__BAKE_TARGET__', 'web');
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createElement } = await import('react');
  const source = `export const App = p => <view><view {...p} key="k"/>
    ${cases.map(([tag, , props]) => `<${tag}${props}/>`).join('')}
    <pressable style={({pressed})=>({opacity:pressed?0:1})}><text>Go</text></pressable>
    <svg><g><path d="M0 0"/></g></svg></view>`;
  const App = await loadApp(await compile(source, 'web'));
  const html = renderToStaticMarkup(createElement(App, { className: 'nested' }));
  assert.match(html, /nested/);
  assert.match(html, /<path d="M0 0"/);
  assert.match(html, /<iframe/);
  assert.match(html, /role="slider"/);
  for (const [, tag] of html.matchAll(/<([\w-]+)/g))
    assert.ok(['div', 'img', 'input', 'button', 'span', 'svg', 'g', 'path', 'iframe', 'link'].includes(tag), tag);
});
