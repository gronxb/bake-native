// Styles and views of React apps in the native bundle.
import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { app, created, deviceRun, firstFrame, mainSource, repo } from './renderer-app.ts';

test('a stylesheet with cascade layers and CSS Color 4 reaches native and is checked at its source', (t) => {
  const { root, build, source } = app(t, 'react');
  const config = (css) =>
    writeFileSync(
      join(root, 'bake.config.ts'),
      `export default ${JSON.stringify({ targets: ['ios', 'android'], css })};`,
    );
  const sheet = (extra = '') =>
    writeFileSync(
      join(root, 'src/index.css'),
      `@layer theme, base, utilities;
@layer utilities {
  .card { background-color: var(--card); border: 1px solid color-mix(in oklab, var(--ring) 50%, transparent); }${extra}
}
@layer base {
  .card { background-color: red; padding: 12px; }
}
@layer theme {
  :root { --card: oklch(0.97 0 0); --ring: oklch(0.7 0.1 250); }
}
`,
    );
  source(`import './index.css';
export function App() { return <bake-container className="card"><bake-text>Ready</bake-text></bake-container>; }`);
  sheet();
  const good = build('ios');
  firstFrame(good);
  const css = readFileSync(good.artifacts['app.css'], 'utf8');
  // The native engine consumes the authored layers and Color 4 values.
  assert.match(css, /@layer theme, base, utilities;/);
  assert.match(css, /@layer utilities\s*\{\s*\.card \{ background-color: var\(--card\);/);
  assert.match(css, /@layer base\s*\{\s*\.card \{ background-color: red;/);
  assert.match(css, /--card: oklch\(0\.97 0 0\)/);
  assert.match(css, /--ring: oklch\(0\.7 0\.1 250\)/);
  assert.match(css, /color-mix\(in oklab, var\(--ring\) 50%, transparent\)/);
  assert.doesNotMatch(css, /:not\(#_/);

  sheet('\n  .card { clip-path: circle(50%); }');
  for (const target of ['ios', 'android']) {
    const report = build(target);
    assert.equal(report.ok, false);
    const error = report.errors?.find((e) => e.id === 'css-clip-path');
    assert.ok(error, JSON.stringify(report));
    assert.deepEqual([error.file.replaceAll('\\', '/'), error.line], ['src/index.css', 4]);
    assert.match(error.message, /clip-path/);
    assert.match(error.message, /Instead: overflow: hidden with border-radius, or clip-path: inset\(50%\)/);
  }
  // css.webOnly: the app names what a native target leaves out, and the build reports it.
  config({ webOnly: ['clip-path'] });
  const dropped = build('ios');
  assert.equal(dropped.ok, true, JSON.stringify(dropped));
  assert.deepEqual(dropped.webOnly, [{ entry: 'clip-path', css: ['clip-path: circle(50%)'] }]);
  assert.doesNotMatch(readFileSync(dropped.artifacts['app.css'], 'utf8'), /clip-path/);

  // An app font earlier on the same line: what the check reports still lands on the declaration.
  cpSync(
    join(repo, 'tests/fail-closed/apps/font-face-android/src/fonts/BakeFace-Regular.ttf'),
    join(root, 'src/BakeFace-Regular.ttf'),
  );
  sheet(
    ' } @font-face { font-family: "Bake Face"; src: url("./BakeFace-Regular.ttf"); } @layer utilities { .card { clip-path: circle(50%); }',
  );
  const afterFont = build('ios');
  assert.equal(afterFont.ok, true, JSON.stringify(afterFont));
  assert.deepEqual(afterFont.webOnly, [{ entry: 'clip-path', css: ['clip-path: circle(50%)'] }]);
  config(undefined);
  const rejected = build('ios');
  const fontError = rejected.errors?.find((e) => e.id === 'css-clip-path');
  assert.ok(fontError, JSON.stringify(rejected));
  assert.deepEqual([fontError.file.replaceAll('\\', '/'), fontError.line], ['src/index.css', 3]);
  assert.match(fontError.message, /clip-path/);
});

test('a web-only pseudo-class inside :is(), :where() or :not() leaves its selector out on native', (t) => {
  const { root, build, source } = app(t, 'react');
  const config = (css) =>
    writeFileSync(
      join(root, 'bake.config.ts'),
      `export default ${JSON.stringify({ targets: ['ios', 'android'], css })};`,
    );
  // What Tailwind writes for `group-has-[>.icon]/alert:col-start-2` and
  // `[&>[data-slot]:not(:has(~[data-slot]))]:rounded-r-lg`.
  writeFileSync(
    join(root, 'src/index.css'),
    `@layer utilities {
  .title { padding: 4px; }
  .title:is(:where(.group\\/alert):has(> .icon) *) { padding: 8px; }
  .group > [data-slot]:not(:has(~ [data-slot])) { border-radius: 6px; }
  .other:is(.a, .b:has(> p)) { margin: 2px; }
  .\\[\\&\\>\\[data-slot\\]\\:not\\(\\:has\\(\\~\\[data-slot\\]\\)\\)\\]\\:rounded-r-lg\\! > [data-slot]:not(:has( ~ [data-slot])) { border-top-right-radius: 4px !important; }
}
`,
  );
  source(`import './index.css';
export function App() { return <bake-container className="title"><bake-text>Ready</bake-text></bake-container>; }`);
  for (const target of ['ios', 'android']) {
    const rejected = build(target);
    assert.equal(rejected.ok, false);
    assert.ok(
      rejected.errors?.filter((e) => e.id === 'css-selector' && e.message.includes(':has(')).length === 4,
      JSON.stringify(rejected),
    );
  }
  config({ webOnly: [':has()'] });
  // Removing :has() still leaves unsupported attribute selectors and :is() arguments.
  const partial = build('ios');
  assert.equal(partial.ok, false);
  assert.deepEqual(
    partial.errors.map((e) => e.id),
    Array(4).fill('css-selector'),
  );

  const selectors = ['.title:is(:has(> .icon))', '.group > .slot:not(:has(~ .slot))', '.other:where(:has(> .label))'];
  writeFileSync(
    join(root, 'src/index.css'),
    ['@layer utilities {', '.title { padding: 4px; }', ...selectors.map((s) => s + ' { padding: 8px; }'), '}'].join(
      '\n',
    ),
  );
  for (const target of ['ios', 'android']) {
    const report = build(target);
    assert.equal(report.ok, true, JSON.stringify(report));
    assert.deepEqual(report.webOnly, [{ entry: ':has()', css: selectors }]);
    const css = readFileSync(report.artifacts['app.css'], 'utf8');
    assert.doesNotMatch(css, /:has/);
    assert.match(css, /\.title(:not\(#_\))* \{\s*padding: 4px/);
  }
});

test('a React native bundle carries the View and Text defaults in its stylesheet, not on each element', async (t) => {
  const { build, source } = app(t, 'react');
  source(`import { StyleSheet, Text, View } from '@bake-native/react';
const styles = StyleSheet.create({ row: { flexDirection: 'row', padding: 8 } });
export default function App() {
  return <View className="screen"><View style={styles.row}><Text>Ready</Text></View></View>;
}`);
  const result = build('ios');
  assert.ok(firstFrame(result).bytes.includes(Buffer.from('Ready')));
  // The adapter's stylesheet, with no specificity: the app's class rules win over the defaults.
  const css = readFileSync(result.artifacts['app.css'], 'utf8');
  assert.match(css, /:where\(bake-container, ?\.bake-view, ?\.bn-view\) ?\{[^}]*flex-direction: ?column/);
  assert.match(css, /:where\(bake-text:not\(bake-text bake-text\), ?\.bake-text\) ?\{[^}]*white-space: ?pre-wrap/);
  // The first commit sends each view's own style and nothing else.
  const { batches } = await deviceRun(result);
  assert.deepEqual(created(batches[0]), [
    ['bake-container', { className: 'screen' }],
    [
      'bake-container',
      { style: { flexDirection: 'row', paddingTop: 8, paddingRight: 8, paddingBottom: 8, paddingLeft: 8 } },
    ],
    ['bake-text', {}],
  ]);
});

test('aria-hidden on a React View builds for native targets and reaches the host; another value fails', async (t) => {
  const { build, source } = app(t, 'react');
  const screen = (value) =>
    source(`import { Text, View } from '@bake-native/react';
export default function App() {
  return <View className="screen"><View aria-hidden=${value}><Text>Decoration</Text></View><Text>Ready</Text></View>;
}`);
  screen('{true}');
  const result = build('ios');
  assert.ok(firstFrame(result).bytes.includes(Buffer.from('Ready')));
  const { batches } = await deviceRun(result);
  assert.deepEqual(created(batches[0]).slice(0, 2), [
    ['bake-container', { className: 'screen' }],
    ['bake-container', { 'aria-hidden': 'true' }],
  ]);
  screen('{1}');
  const error = build('ios').errors.find((e) => e.id === 'react-prop');
  assert.equal(error?.file, 'src/App.tsx');
  assert.match(error.message, /aria-hidden must be a boolean/);
});

// Builds with an environment variable set for the `bake` process.
function withEnv(name, value, run) {
  const before = process.env[name];
  process.env[name] = value;
  try {
    return run();
  } finally {
    if (before === undefined) delete process.env[name];
    else process.env[name] = before;
  }
}

test('a React view written in JSX is a host element in the native bundle and renders what its component renders', async (t) => {
  const { root, build, source } = app(t, 'react');
  // A view the build cannot rewrite stays a component: here it is passed to createElement.
  writeFileSync(
    join(root, 'src/Badge.tsx'),
    `import { createElement } from 'react';
import { Text } from '@bake-native/react';
export const Badge = ({ label }: { label: string }) => createElement(Text, { className: 'badge', style: { fontWeight: 'bold' } }, label);
`,
  );
  const screen = (more = '') =>
    source(`import { Pressable, StyleSheet, Text, View } from '@bake-native/react';
import { Badge } from './Badge';
const styles = StyleSheet.create({ row: { flexDirection: 'row', padding: 8 } });
export default function App() {
  return <View className="screen" testID="screen">
    <View style={styles.row} accessibilityLabel="Itinerary"><Text style={{ fontSize: 16 }}>Ready</Text><Badge label="New" /></View>
    <Pressable onPress={() => {}} accessibilityRole="button"><Text>Open</Text></Pressable>${more}
  </View>;
}`);
  screen();
  const bundle = mainSource;
  // A frame without the identity of the bytecode it was baked with.
  const frameContent = (result) => {
    const content = Buffer.from(firstFrame(result).bytes);
    const identity = Buffer.alloc(8);
    identity.writeBigUInt64LE(BigInt(`0x${result.hbcFnv}`));
    const at = content.indexOf(identity);
    assert.ok(at >= 0, 'the frame names its bytecode');
    return content.fill(0, at, at + 8);
  };
  const rewritten = build('ios');
  const frame = frameContent(rewritten);
  const js = bundle(rewritten);
  assert.match(js, /\("bake-container", \/\* @__PURE__ \*\/ (?:require_vendor\.)?View\.\$\$bakeHost\(\{/);
  assert.match(js, /\("bake-text", \/\* @__PURE__ \*\/ (?:require_vendor\.)?Text\.\$\$bakeHost\(\{/);
  assert.match(js, /\("bake-container", \/\* @__PURE__ \*\/ (?:require_vendor\.)?Pressable\.\$\$bakeHost\(\{/);
  assert.match(js, /createElement\)\((?:require_vendor\.)?Text, \{/, 'the Badge keeps its component');
  const first = created((await deviceRun(rewritten)).batches[0]);
  assert.deepEqual(
    first.map(([type]) => type),
    ['bake-container', 'bake-container', 'bake-text', 'bake-text', 'bake-container', 'bake-text'],
  );
  assert.deepEqual(first[1], [
    'bake-container',
    {
      style: { flexDirection: 'row', paddingTop: 8, paddingRight: 8, paddingBottom: 8, paddingLeft: 8 },
      'aria-label': 'Itinerary',
    },
  ]);
  assert.deepEqual(first[3], ['bake-text', { style: { fontWeight: 'bold' }, className: 'badge' }]);
  // The same app with every view a component: the same first frame and the same first commit.
  const components = withEnv('BAKE_REACT_HOST_CALLS', '0', () => build('ios'));
  assert.doesNotMatch(bundle(components), /\.\$\$bake(Host|AsWritten)\(/);
  assert.notEqual(components.hbcFnv, rewritten.hbcFnv);
  assert.deepEqual(frameContent(components), frame);
  assert.deepEqual(created((await deviceRun(components)).batches[0]), first);

  // A view the build reads in full (a class, children and a style of properties the host has as
  // they are written) takes its props object as it is: the element has what the component gives
  // it, in the order the props are written.
  screen(`
    <View className="dot" style={{ position: 'absolute', width: 12, height: 12, backgroundColor: '#16a34a' }}><Text>1</Text></View>`);
  const written = build('ios');
  assert.match(
    bundle(written),
    /\("bake-container", \/\* @__PURE__ \*\/ (?:require_vendor\.)?View\.\$\$bakeAsWritten\(\{\s*className: "dot"/,
  );
  assert.match(
    bundle(written),
    /\("bake-text", \/\* @__PURE__ \*\/ (?:require_vendor\.)?Text\.\$\$bakeAsWritten\(\{ children: "1" \}\)/,
  );
  const dot = created((await deviceRun(written)).batches[0]).slice(-2);
  assert.deepEqual(dot, [
    [
      'bake-container',
      { className: 'dot', style: { position: 'absolute', width: 12, height: 12, backgroundColor: '#16a34a' } },
    ],
    ['bake-text', {}],
  ]);
  assert.deepEqual(Object.keys(dot[0][1]), ['className', 'style']);
  const asComponents = withEnv('BAKE_REACT_HOST_CALLS', '0', () => build('ios'));
  assert.deepEqual(created((await deviceRun(asComponents)).batches[0]).slice(-2), dot);
});
