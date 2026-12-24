import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test, vi } from 'vitest';
import { compile } from 'octane/compiler';
import {
  createMockHost,
  formatViewUaCss,
  NO_DIRECT,
  TAG_ID,
  VIEW_COMPUTED_DEFAULTS,
  VIEW_UA_DECLARATIONS,
} from '@bake-native/core/host';
import { transform } from '@bake-native/core';
import { SUPPORT } from 'bake-native/compiler';
import { lowerViews } from '../compiler/lower-views.ts';
import { octaneStyle } from './style.js';
import { primitiveName } from './native-primitives.js';

const pairs = {
  view: 'View',
  text: 'Text',
  pressable: 'Pressable',
  image: 'Image',
  'scroll-view': 'ScrollView',
  list: 'List',
  input: 'TextInput',
  switch: 'Switch',
  slider: 'Slider',
  spinner: 'ActivityIndicator',
  modal: 'Modal',
  svg: 'Svg',
  webview: 'WebView',
  custom: 'CustomView',
};
const file = '/app/src/App.tsrx';
const app = (body: string) => `export function App(props) @{\n  ${body}\n}`;

test('each spelling selects the canonical primitive and compiles without hand-written imports', () => {
  assert.deepEqual(SUPPORT.elements.authoring, Object.keys(pairs));
  for (const [alias, component] of Object.entries(pairs)) {
    assert.equal(primitiveName(alias), component);
    assert.equal(primitiveName(component), component);
    for (const target of ['ios', 'web']) {
      const lower = (tag: string) => lowerViews(app(`<${tag} />`), file, target)?.code ?? app(`<${tag} />`);
      const code = lower(alias);
      assert.equal(code, lower(component), alias);
      if (!['view', 'text', 'svg'].includes(alias)) {
        assert.ok(code.startsWith(`import { ${component} as Bake${component} } from "@bake-native/octane";`), code);
      }
      assert.equal(code.split('\n').length, 3);
      assert.doesNotThrow(() => compile(code, file, { mode: 'client', hmr: false }));
    }
  }
  assert.equal(primitiveName('constructor'), undefined);
  assert.equal(primitiveName('ViewRef'), undefined);
});

test('alias lowering respects SVG children, existing controls, bindings and component-only props', () => {
  const source =
    `import { Slider } from './local';\n` +
    app(`<view ref={props.ref}>
    <svg><title>label</title><path d="M0 0" /></svg>
    <input type="text" /><Slider /><input onChangeText={props.change} />
    <text numberOfLines={2}>body</text>
  </view>`);
  const result = lowerViews(source, file, 'ios')!.code;
  assert.match(result, /<svg><title>label<\/title><path d="M0 0" \/><\/svg>/);
  assert.match(result, /<BakeTextInput type="text" \/><Slider \/>/);
  assert.match(result, /<BakeView ref=\{props.ref\}>/);
  assert.match(result, /<BakeTextInput onChangeText=/);
  assert.match(result, /<BakeText numberOfLines=\{2\}>body<\/BakeText>/);
  assert.equal(lowerViews(app('<Local>{"<view />"}</Local>'), file, 'ios'), null);
});

test('refs and spread props keep pressable on the component path', () => {
  for (const target of ['web', 'ios']) {
    const code = lowerViews(
      app('<pressable ref={props.ref} {...props.rest} onPress={props.press} />'),
      file,
      target,
    )!.code;
    assert.match(code, /<BakePressable ref=\{props.ref\} \{\.\.\.props.rest\} onPress=\{props.press\} \/>/);
    assert.doesNotThrow(() => compile(code, file, { mode: 'client', hmr: false }));
  }
});

test('web Pressable inherits typography and resets button margins at zero specificity', () => {
  const css = readFileSync(new URL('./primitives.css', import.meta.url), 'utf8');
  const rule = /:where\(\.bake-pressable\)\s*\{([^}]*)\}/.exec(css);
  assert.ok(rule);
  const declarations = rule[1].split(';').map((entry) => entry.trim());
  for (const entry of ['font: inherit', 'color: inherit', 'margin: 0']) assert.ok(declarations.includes(entry), entry);
});

test('web Modal resets the focus outline and what the browser gives a popover at zero specificity', () => {
  const css = readFileSync(new URL('./primitives.css', import.meta.url), 'utf8');
  const webBlock = /@supports not \(-bake-native: true\)\s*\{([\s\S]*)\}\s*$/.exec(css);
  assert.ok(webBlock);
  const rule = /:where\(\.bake-modal\)\s*\{([^}]*)\}/.exec(webBlock[1]);
  assert.ok(rule);
  const declarations = rule[1]
    .split(';')
    .map((entry) => entry.trim())
    .filter(Boolean);
  assert.deepEqual(declarations, ['outline: none', 'border: 0 solid', 'color: inherit', 'overflow: visible']);
});

test('Octane Pressable static display check warns on block/inline-block and ignores allowed values and View', () => {
  const warnings: string[] = [];
  const source = `import { Pressable, View } from '@bake-native/octane';
export function App() @{
  <view>
    <pressable style={{ display: 'block' }} />
    <Pressable style={{ display: 'inline-block' }} />
    <pressable style="display: flow-root; height: 48px" />
    <pressable style={{ display: 'flex' }} />
    <pressable style={{ display: 'inline-flex' }} />
    <pressable style={{ display: 'grid' }} />
    <pressable style={{ display: 'inline-grid' }} />
    <pressable style={{ display: 'none' }} />
    <pressable style={{ display: 'contents' }} />
    <View style={{ display: 'block' }} />
    <view style={{ display: 'inline-block' }} />
  </view>
}`;
  lowerViews(source, file, 'web', true, { warn: (message) => warnings.push(message) });
  const displayWarnings = warnings.filter((w) => w.includes('display:'));
  assert.equal(displayWarnings.length, 3);
  assert.match(
    displayWarnings[0],
    /:4:.*display: "block".*display: flex \(or inline-flex\).*alignItems.*justifyContent/,
  );
  assert.match(
    displayWarnings[1],
    /:5:.*display: "inline-block".*display: flex \(or inline-flex\).*alignItems.*justifyContent/,
  );
  assert.match(
    displayWarnings[2],
    /:6:.*display: "flow-root".*display: flex \(or inline-flex\).*alignItems.*justifyContent/,
  );
});

test('View UA CSS has only the shared three declarations and never overlays author signals', () => {
  const css = readFileSync(new URL('./primitives.css', import.meta.url), 'utf8').replace(/\s+/g, ' ');
  assert.ok(css.includes(formatViewUaCss(':where([data-bn-view])')));
  assert.deepEqual(Object.keys(VIEW_UA_DECLARATIONS), ['display', 'flexDirection', 'boxSizing']);
  assert.equal(VIEW_COMPUTED_DEFAULTS.flexShrink, 1);
  assert.equal(VIEW_COMPUTED_DEFAULTS.position, 'static');
  const { flexShrink, position } = VIEW_COMPUTED_DEFAULTS;
  assert.ok(css.includes(`:where(bake-container) { flex-shrink: ${flexShrink}; position: ${position}; }`));
  const style = Object.defineProperty({ opacity: { value: 0.25 } }, NO_DIRECT, { value: true });
  assert.equal(octaneStyle(style), style);
  assert.equal(octaneStyle(undefined), undefined);
});

test('lowercase pass-through tags preserve the direct $ signal host template', async () => {
  const source = `import { createScope } from 'octane/signals';
    const scope = createScope({scopeKey: 'lowercase'});
    export const pose$ = scope.signal$(null, null);
    export function App() @{
      <view style={{transform: pose$}}><text>label</text></view>
    }`;
  const result = lowerViews(source, file, 'android')!;
  assert.equal(result.count, 2);
  const { code } = compile(result.code, file, {
    mode: 'client',
    hmr: false,
    renderer: {
      id: 'native',
      target: 'universal',
      text: 'host',
      module: 'bake:renderer',
      capabilities: ['scoped-styles', 'visibility', 'class-name-alias', 'signal-bindings'],
    },
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  for (const flag of [
    'DIALOGS',
    'ELEMENT_API',
    'HOST_TEMPLATES',
    'CANVAS',
    'MEDIA',
    'PAGE_ELEMENTS',
    'PHASE_TIMINGS',
    'POPOVER',
    'VIEW_REF',
    'VISIBILITY',
    'WEB_CRYPTO',
    'WEB_FETCH',
  ]) {
    vi.stubGlobal('__BAKE_' + flag + '__', false);
  }
  const host = createMockHost();
  host.tryStyleTranslate = vi.fn(() => true);
  vi.stubGlobal('__BAKE_DIRECT__', true);
  vi.stubGlobal('__bn', host);
  const { mount } = await import('./renderer.js');
  const linked = code
    .replaceAll("'bake:renderer'", JSON.stringify(import.meta.resolve('octane/universal/native')))
    .replaceAll("'octane/signals'", JSON.stringify(import.meta.resolve('octane/signals')));
  const { App, pose$ } = await import('data:text/javascript,' + encodeURIComponent(linked));
  pose$.set(transform().translate(1, 2));
  mount(App);
  await new Promise((resolve) => setImmediate(resolve));
  const view = host._root.children[0];
  assert.equal(view.kind, TAG_ID.View);
  assert.equal(view.children[0].kind, TAG_ID.Text);
  const { commits, styleCalls } = host._stats;
  pose$.set(transform().translate(3, 4));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(host.tryStyleTranslate.mock.calls.at(-1), [view, 3, 4]);
  assert.equal(host._stats.commits, commits);
  assert.equal(host._stats.styleCalls, styleCalls);
});

test('the web bundle includes both View paths and the other thirteen aliases', () => {
  const root = mkdtempSync(join(tmpdir(), 'bake-octane-aliases-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const repo = fileURLToPath(new URL('../../../', import.meta.url));
  symlinkSync(join(repo, 'node_modules'), join(root, 'node_modules'), 'junction');
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'package.json'), '{"name":"octane-aliases","type":"module"}');
  writeFileSync(
    join(root, 'src/App.tsrx'),
    app(`<view>
    <view className="wrapped"><pressable><text>label</text></pressable><image source="icon.png" /></view>
    <scroll-view><input /><switch /><slider /><spinner /></scroll-view>
    <list data={[]} itemHeight={40} renderItem={() => null} />
    <modal visible={false}><svg><path d="M0 0" /></svg></modal>
    <webview html="Hello" /><custom customTypeId={142} />
  </view>`),
  );
  const out = join(root, 'dist');
  execFileSync(
    process.execPath,
    [join(repo, 'packages/cli/dist/bake.js'), 'build', '--root', root, '--target', 'web', '--out', out, '--json'],
    { encoding: 'utf8' },
  );
  const assets = readdirSync(out, { recursive: true, encoding: 'utf8' });
  const read = (ext: string) =>
    assets
      .filter((name) => name.endsWith(ext))
      .map((name) => readFileSync(join(out, name), 'utf8'))
      .join('');
  assert.match(read('.css'), /data-bn-view/);
  assert.ok(read('.js').split('data-bn-view').length >= 3);
});
