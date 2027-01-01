// node --test packages/react/src/host-calls.test.ts
//
// The rewrite of built-in view calls to host element calls on native targets: what it rewrites,
// what stays a component, which views take their props as they are written, and that its source
// map keeps every position.
import assert from 'node:assert/strict';
import { test, vi, onTestFinished } from 'vitest';
// @ts-ignore -- bake-native/compiler is built into packages/cli/dist/compiler.js without .d.ts
import { decodeMappings, parseSync } from 'bake-native/compiler';
import { cases } from '../test/intrinsic-cases.ts';
import { HOST_TAGS, applyEdits, hostCallEdits } from '../compiler/host-calls.ts';

const RUNTIME = `import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";`;
const VIEWS = `import { Image, Pressable, SafeAreaView, Text, View } from "@bake-native/react";`;
// A module as the JSX transform leaves it.
const module = (body, imports = `${VIEWS}\n${RUNTIME}`) => `${imports}\nexport function App(props) {\n${body}\n}\n`;
function rewrite(code) {
  const edits = hostCallEdits(parseSync('app.js', code).program);
  return edits && applyEdits(code, edits, 'app.js');
}
const body = (code) => rewrite(code)?.code.split('\n').slice(3, -2).join('\n') ?? null;

test('a built-in view written in JSX becomes a call for its host element', () => {
  assert.equal(
    body(
      module(`  return /* @__PURE__ */ _jsxs(View, {
    className: "row",
    style: props.style,
    children: [/* @__PURE__ */ _jsx(Text, { children: props.name }), /* @__PURE__ */ _jsx(Image, { source: props.logo }, "logo")]
  }, props.id);`),
    ),
    `  return /* @__PURE__ */ _jsxs("bake-container", /* @__PURE__ */ View.$$bakeHost({
    className: "row",
    style: props.style,
    children: [/* @__PURE__ */ _jsx("bake-text", /* @__PURE__ */ Text.$$bakeAsWritten({ children: props.name })), /* @__PURE__ */ _jsx("bake-image", /* @__PURE__ */ Image.$$bakeHost({ source: props.logo }), "logo")]
  }), props.id);`,
  );
  assert.equal(
    body(module(`  return _jsx(Pressable, { onPress: props.go, "aria-x": 1, children: "Go" });`)),
    `  return _jsx("bake-container", /* @__PURE__ */ Pressable.$$bakeHost({ onPress: props.go, "aria-x": 1, children: "Go" }));`,
  );
  assert.equal(
    body(module(`  return _jsx(SafeAreaView, { edges: ["top"], style: { paddingTop: 8 } });`)),
    `  return _jsx("bake-container", /* @__PURE__ */ SafeAreaView.$$bakeHost({ edges: ["top"], style: { paddingTop: 8 } }));`,
  );
});

test('the host elements are the ones the components render', async () => {
  globalThis.__BAKE_TARGET__ = 'ios';
  const { createElement } = await import('react');
  const primitives = await import('./primitives.js');
  for (const [name, tag] of Object.entries(HOST_TAGS)) {
    const props = name === 'Image' ? { source: 'a.png' } : { children: 'x' };
    const element = primitives[name](props);
    assert.equal(element.type, tag, name);
    // The component and the rewritten call build the element from the same function.
    assert.deepEqual(createElement(tag, primitives[name].$$bakeHost(props)).props, element.props, name);
  }
});

test('only the named imports of the package are rewritten, by their local names', () => {
  assert.equal(
    body(
      module(
        `  return _jsx(Box, { children: _jsx(Label, { children: props.name }) });`,
        `import { Text as Label, View as Box } from "@bake-native/react";\n${RUNTIME}`,
      ),
    ),
    `  return _jsx("bake-container", /* @__PURE__ */ Box.$$bakeAsWritten({ children: _jsx("bake-text", /* @__PURE__ */ Label.$$bakeAsWritten({ children: props.name })) }));`,
  );
  const use = `  return _jsx(View, { children: props.name });`;
  assert.equal(rewrite(module(use, `import { View } from "./views.js";\n\n${RUNTIME}`)), null, 'another module');
  assert.equal(
    rewrite(
      module(
        `  return _jsx(Bake.View, { children: props.name });`,
        `import * as Bake from "@bake-native/react";\n\n${RUNTIME}`,
      ),
    ),
    null,
    'a namespace import',
  );
  assert.equal(
    rewrite(module(use, `${VIEWS}\nimport { jsx as _jsx } from "./my-runtime.js";`)),
    null,
    'another runtime',
  );
  assert.equal(
    rewrite(
      module(
        `  return createElement(View, { className: "row" }, props.name);`,
        `${VIEWS}\nimport { createElement } from "react";`,
      ),
    ),
    null,
    'createElement',
  );
  // List is a component with hooks: it stays one.
  assert.equal(
    rewrite(
      module(
        `  return _jsx(List, { data: props.rows, itemHeight: 40, renderItem: props.row });`,
        `import { List } from "@bake-native/react";\n\n${RUNTIME}`,
      ),
    ),
    null,
    'List',
  );
});

test('a call the build cannot read keeps the component', () => {
  for (const [name, call] of [
    ['a spread', `_jsx(View, { ...props.rest, className: "row" })`],
    ['a computed name', `_jsx(View, { [props.name]: 1 })`],
    ['a key among the props', `_jsx(View, { key: props.id, className: "row" })`],
    ['props that are not written here', `_jsx(View, props)`],
    ['no props', `_jsx(View)`],
    ['more arguments than the runtime takes', `_jsx(View, { className: "row" }, void 0, false)`],
    ['Pressable with long press', `_jsx(Pressable, { onLongPress: props.hold, children: "Go" })`],
    [
      'Pressable with function style',
      `_jsx(Pressable, { style: ({ pressed }) => ({ opacity: pressed ? 0.5 : 1 }), children: "Go" })`,
    ],
    ['Pressable with forwarded style prop', `_jsx(Pressable, { style: props.style, children: "Go" })`],
    ['Pressable with forwarded children prop', `_jsx(Pressable, { onPress: props.go, children: props.children })`],
  ])
    assert.equal(rewrite(module(`  return ${call};`)), null, name);
  // One call that stays does not keep the others.
  assert.equal(
    body(
      module(
        `  return _jsx(View, { children: [_jsx(Text, { ...props.title }), _jsx(Text, { children: props.name })] });`,
      ),
    ),
    `  return _jsx("bake-container", /* @__PURE__ */ View.$$bakeAsWritten({ children: [_jsx(Text, { ...props.title }), _jsx("bake-text", /* @__PURE__ */ Text.$$bakeAsWritten({ children: props.name }))] }));`,
  );
});

test('a name the file uses outside an element keeps its component', () => {
  const kept = (code) => rewrite(`${VIEWS}\n${RUNTIME}\n${code}\n`);
  // `View` is a value here; `Text` is only ever an element's type.
  assert.match(
    kept(
      `const Box = View;\nexport const App = (props) => _jsx(Box, { children: _jsx(View, { children: _jsx(Text, { children: props.name }) }) });`,
    ).code,
    /_jsx\(Box, \{ children: _jsx\(View, \{ children: _jsx\("bake-text", \/\* @__PURE__ \*\/ Text\.\$\$bakeAsWritten\(\{ children: props\.name \}\)\) \}\) \}\)/,
  );
  assert.equal(
    kept(`export const Row = memo(View);\nexport const App = () => _jsx(View, { className: "row" });`),
    null,
    'an argument',
  );
  assert.equal(kept(`export { View };\nexport const App = () => _jsx(View, { className: "row" });`), null, 'an export');
  // A local binding of the same name: these elements are not the built-in view.
  assert.equal(kept(`function Row({ View }) {\n  return _jsx(View, { className: "row" });\n}`), null, 'a parameter');
  assert.equal(
    kept(`function Row() {\n  const View = pick();\n  return _jsx(View, { className: "row" });\n}`),
    null,
    'a local',
  );
  // The same for the runtime's functions.
  assert.equal(kept(`function Row(_jsx) {\n  return _jsx(View, { className: "row" });\n}`), null, 'a local jsx');
  assert.equal(
    kept(`export const create = _jsx;\nexport const App = () => _jsx(View, { className: "row" });`),
    null,
    'jsx as a value',
  );
  // A property of that name is no use of the view.
  assert.match(
    kept(`export const App = (props) => _jsx(View, { className: props.theme.View, children: { View: 1 }.View });`).code,
    /_jsx\("bake-container", \/\* @__PURE__ \*\/ View\.\$\$bakeAsWritten\(/,
  );
});

test('a view the build reads in full takes its props as they are written', () => {
  // Which function a view calls: `$$bakeAsWritten` returns the props object on a device.
  const calls = (view, props) => rewrite(module(`  return _jsx(${view}, ${props});`)).code.match(/\$\$bake(\w+)\(/)[1];
  for (const [view, props] of [
    ['View', `{}`],
    ['View', `{ className: props.name, children: props.rows }`],
    [
      'View',
      `{ className: "ball", style: { position: "absolute", width: props.size, height: props.size, borderRadius: props.size / 2, backgroundColor: props.color, transform: props.at } }`,
    ],
    ['View', `{ style: { opacity: props.shown ? 1 : 0, "zIndex": 2, top, left } }`],
    [
      'Text',
      `{ className: "pill", style: { color: props.color, fontWeight: "bold", backgroundColor: props.fill }, children: props.label }`,
    ],
  ])
    assert.equal(calls(view, props), 'AsWritten', `${view} ${props}`);
  for (const [why, view, props] of [
    ['a prop with another name on the host', 'View', `{ testID: "row" }`],
    ['a prop with another name on the host', 'View', `{ className: "row", accessibilityLabel: props.label }`],
    ['a ref', 'View', `{ ref: props.box, className: "row" }`],
    ['a layout listener', 'View', `{ onLayout: props.measure }`],
    ['a style that is not written here', 'View', `{ style: props.style }`],
    ['a style from StyleSheet.create', 'View', `{ style: styles.row }`],
    ['a style array', 'Text', `{ style: [styles.pill, { color: props.color }] }`],
    ['a spread in the style', 'View', `{ style: { ...props.box, width: 10 } }`],
    ['a computed property', 'View', `{ style: { [props.side]: 4 } }`],
    ['a getter', 'View', `{ style: { get width() { return 4; } } }`],
    ['a shorthand the adapter expands', 'View', `{ style: { padding: 4 } }`],
    ['a shorthand the adapter expands', 'View', `{ style: { marginHorizontal: props.gap } }`],
    ['a shorthand the adapter expands', 'View', `{ style: { flex: 1 } }`],
    ['a value the adapter converts', 'Text', `{ style: { fontSize: 16 } }`],
    ['a value the adapter converts', 'Text', `{ style: { lineHeight: 20, color: "red" } }`],
    ['a value the adapter converts', 'Text', `{ style: { fontFamily: "System" } }`],
    ['a value the adapter converts', 'Text', `{ style: { textAlign: "auto" } }`],
    ['a value the adapter converts', 'View', `{ style: { fontSize: 16 } }`],
    ['a property no view has', 'View', `{ style: { elevation: 2 } }`],
    ['a property no view has', 'View', `{ style: { __proto__: props.base } }`],
    ['a property no view has', 'View', `{ style: { constructor: 1 } }`],
    ['a view with defaults of its own', 'Pressable', `{ className: "go", children: "Go" }`],
    ['a view with props of its own', 'Image', `{ className: "logo" }`],
  ])
    assert.equal(calls(view, props), 'Host', `${why}: ${view} ${props}`);
});

test('the source map keeps every position of the module', () => {
  const code = module(`  const rows = props.rows.map((row) => /* @__PURE__ */ _jsx(View, {
    className: "row",
    children: /* @__PURE__ */ _jsx(Text, { children: row.name })
  }, row.id));
  return /* @__PURE__ */ _jsx(View, { className: "list", children: rows });`);
  const { code: out, map } = rewrite(code);
  assert.deepEqual([map.version, map.sources], [3, ['app.js']]);
  const before = code.split('\n'),
    after = out.split('\n');
  assert.equal(after.length, before.length);
  const mapped = new Set();
  for (const [row, segments] of decodeMappings(map).entries()) {
    for (const [column, , line, original] of segments) {
      assert.equal(line, row);
      mapped.add(`${line}:${original}`);
      // A character that stayed, or the host tag in the place of the view's name.
      if (after[row][column] !== before[line][original]) {
        assert.equal(after[row][column], '"', `${row}:${column}`);
        assert.match(before[line].slice(original), /^(View|Text)\b/);
      }
    }
  }
  // Every character of the module but the rest of each replaced name.
  let characters = 0;
  for (const [line, text] of before.entries())
    for (let column = 0; column < text.length; column++) {
      characters++;
      if (!mapped.has(`${line}:${column}`))
        assert.match(text.slice(0, column + 1), /(View|Text)$|(Vie|Tex)$|(Vi|Te)$/, `${line}:${column} ${text}`);
    }
  assert.equal(characters - mapped.size, 3 * 3);
});

test('intrinsics mount the same fibers as components and a simple view reuses the written props', async () => {
  vi.stubGlobal('__BAKE_TARGET__', 'ios');
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const { transformWithOxc } = await import('vite');
  const { lowerViews } = await import('../compiler/intrinsics.ts');
  const { reactRenderer } = await import('./native-reconciler.js');
  const { View } = await import('./primitives.js');
  const props = { className: 'row' };
  assert.equal(View.$$bakeAsWritten(props), props);
  let committed;
  vi.stubGlobal('__BAKE_DEV__', true);
  vi.stubGlobal('__REACT_DEVTOOLS_GLOBAL_HOOK__', {
    supportsFiber: true,
    inject: () => 1,
    onCommitFiberRoot(_id, root) {
      committed = root.current;
    },
  });
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (type) => ({ type }) },
    getPublicInstance: () => ({}),
    updates: { classify: () => 'update' },
    prepareBatch: () => ({ apply() {} }),
  });
  async function mount(source: string) {
    const lowered = lowerViews(source, 'App.tsx', 'ios');
    const { code } = await transformWithOxc(lowered.code, 'App.tsx', {
      jsx: { runtime: 'automatic', development: false },
    });
    const resolved = (rewrite(code)?.code ?? code).replace(
      /from "([^"]+)"/g,
      (_, specifier) => 'from "' + import.meta.resolve(specifier) + '"',
    );
    const { App } = await import('data:text/javascript;base64,' + Buffer.from(resolved).toString('base64'));
    root.render(App, { go() {}, style: () => ({ opacity: 1 }) });
    assert.equal(committed.child.type, App);
    function fibers(node) {
      if (!node) return [];
      return [[typeof node.type === 'string' ? node.type : node.tag, fibers(node.child)], ...fibers(node.sibling)];
    }
    return fibers(committed.child.child);
  }
  try {
    for (const [tag, component, attrs] of [...cases, ['pressable', 'Pressable', ' style={p.style}']]) {
      const lower = await mount(`export const App=p=><${tag}${attrs}/>`);
      const upper = await mount(
        `import {${component}} from '@bake-native/react'; export const App=p=><${component}${attrs}/>`,
      );
      assert.deepEqual(lower, upper, tag);
      if (tag === 'view') assert.deepEqual(lower, [['bake-container', []]]);
    }
    const nested = await mount('export const App=()=> <view><view {...{className:"a"}} key="k"/></view>');
    assert.deepEqual(
      nested,
      await mount(VIEWS + 'export const App=()=> <View><View {...{className:"a"}} key="k"/></View>'),
    );
  } finally {
    root.dispose();
  }
});
