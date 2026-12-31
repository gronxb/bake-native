import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseAst } from 'vite';
import { BUILTIN_VIEWS } from '@bake-native/core/host';
import {
  BUILTIN_VIEW_SUPPORT,
  builtinViewIssues,
  customViewUses,
  type BuiltinViewIssue,
  type BundleChunk,
} from '../src/fail-closed/builtin-views.ts';

// `//# file` lines split the bundle into source files, as a source map would.
function run(code: string, target = 'windows', own?: Set<string>) {
  return builtinViewIssues([chunk('app.js', code)], target, own).map(place);
}

const chunk = (file: string, code: string): BundleChunk => ({
  file,
  code,
  program: parseAst(code),
  sourceOf: (offset) => [...code.slice(0, offset).matchAll(/\/\/# (\S+)/g)].at(-1)?.[1] ?? '',
});
const place = ({ subject, chunk, start }: BuiltinViewIssue) =>
  `${subject}@${chunk.sourceOf(start)}:${chunk.code.slice(start).match(/^[\w.]+/)![0]}`;

const react = `(function () {
//# web-view.js
const webViewSpec = { name: "WebView", onEvent() {} };
const Browser = /* @__PURE__ */ defineCustomView({ ...webViewSpec, renderWeb() {} });
function WebView(props) { return createElement(Browser, props); }
//# App.tsx
function App() { return createElement(WebView, { uri: "https://example.com" }); }
mount(App);
})();`;

const octane = `(function () {
//# web-view.tsrx
const webViewSpec = { name: "WebView" };
const NativeWebView = defineCustomView$1(webViewSpec);
const WebView = defineUniversalComponent("native", function WebView(props) {
  return universalComponent("native", NativeWebView, [props]);
});
//# App.tsrx
const App = defineUniversalComponent("native", function App() {
  universalIf(SHOWN, () => universalComponent("native", WebView, []), () => null);
});
mount(App);
})();`;

test('the support list names the views the runtime names', () => {
  assert.deepEqual(Object.keys(BUILTIN_VIEW_SUPPORT).sort(), [...BUILTIN_VIEWS].sort());
});

test('a built-in view on a desktop target is reported where the app uses it', () => {
  for (const target of ['mac', 'windows']) {
    assert.deepEqual(run(react, target), ['WebView@App.tsx:WebView'], target);
    assert.deepEqual(run(octane.replace('SHOWN', 'true'), target), ['WebView@App.tsrx:WebView'], target);
  }
  for (const target of ['ios', 'android']) assert.deepEqual(run(react, target), [], target);
});

test('the build uses the words of the runtime error', () => {
  const [issue] = builtinViewIssues([chunk('app.js', react)], 'windows');
  assert.match(issue.message, /^WebView is not available on windows: .+ Instead: .+BAKE_TARGET.+ \(view-web-view\)\.$/);
});

test('dead uses, unused views, own implementations and other views are not reported', () => {
  assert.deepEqual(run(octane.replace('SHOWN', 'false')), []);
  assert.deepEqual(run('const Browser = defineCustomView({ name: "WebView" });'), []);
  assert.deepEqual(run(react, 'windows', new Set(['WebView'])), []);
  assert.deepEqual(run(react.replace('"WebView"', '"Swatch"')), []);
});

test('customViewUses finds the live uses of the named views, whoever brings them', () => {
  const gauge = react.replaceAll('WebView', 'Gauge');
  const uses = (names: string[], code = gauge) => customViewUses([chunk('app.js', code)], new Set(names));
  assert.deepEqual(
    uses(['Gauge', 'Other']).map(({ view, chunk, start }) => [view, chunk.sourceOf(start)]),
    [['Gauge', 'App.tsx']],
  );
  assert.deepEqual(uses(['Other']), []);
  assert.deepEqual(uses(['Gauge'], gauge.replace('createElement(Gauge', 'createElement(Text')), []);
});

test('a view that is only used in its own file is reported at its definition', () => {
  assert.deepEqual(run('const Scanner = defineCustomView({ name: "CameraView" }); mount(Scanner);'), [
    'CameraView@:defineCustomView',
  ]);
});

test('a use is found in the chunk that requires the renderer, and only when that chunk uses it', () => {
  const getter = (name: string) =>
    `Object.defineProperty(exports, "${name}", { enumerable: true, get: function () { return ${name}; } });\n`;
  const vendor = chunk(
    'chunks/vendor.js',
    `${react.split('//# App.tsx')[0]}//# renderer.js\n${getter('WebView')}${getter('Text')}})();`,
  );
  const app = (body: string) =>
    chunk('screens/app.js', `//# App.tsx\nconst require_vendor = require("../chunks/vendor.js");\n${body}`);
  assert.deepEqual(builtinViewIssues([app('jsx(require_vendor.WebView, {});'), vendor], 'windows').map(place), [
    'WebView@App.tsx:require_vendor.WebView',
  ]);
  assert.deepEqual(builtinViewIssues([app('jsx(require_vendor.Text, {});'), vendor], 'windows'), []);
  assert.deepEqual(
    builtinViewIssues(
      [app('universalIf(false, () => jsx(require_vendor.WebView, {}), () => null);'), vendor],
      'windows',
    ),
    [],
  );
});
