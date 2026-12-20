import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { onTestFinished, test, vi } from 'vitest';
import { SUPPORT } from '@bake-native/compiler';
import { lowerViews } from '../../octane/compiler/lower-views.ts';
import { builtInViews } from '../src/build-plugins.ts';
import { cssSources } from '../src/build-css.ts';

const root = resolve('app');
const file = join(root, 'src', 'App.tsrx');
const source = (body: string) => `export function App(props) @{ ${body} }`;

for (const target of ['ios', 'web']) {
  const transform = builtInViews(target, lowerViews, { root }).transform.handler;
  test(`${target} validates shared tags before host lowering, including hot updates`, () => {
    for (const name of ['bake-container', 'bake-text', 'section', 'typo', 'svg-text', 'path', 'g', 'circle']) {
      assert.throws(() => transform(source(`<${name} />`), file + '?t=1'), new RegExp('<' + name + '>'));
    }
    assert.throws(() => transform(source('<svg><g><text>bad</text></g></svg>'), file), /Use <svg-text> inside <svg>\./);
    const code = transform(
      "import { Svg as Icon } from '@bake-native/octane';" +
        source('<><Icon><defs/><g><svg-text x="1">hi</svg-text><rect/></g></Icon><text>body</text></>'),
      file,
    )!.code;
    assert.match(code, /<svg><defs\/><g><text x="1">hi<\/text><rect\/><\/g><\/svg>/);
    assert.ok(code.includes(target === 'web' ? '<span>body</span>' : '<bake-text>body</bake-text>'));
    for (const path of ['App.web.tsrx', 'node_modules/lib/Widget.tsrx', 'native/views/generated/Chart.tsrx']) {
      assert.equal(transform(source('<div><input type="checkbox" /></div>'), join(root, path)), null);
    }
  });

  test(`${target} reports primitive selectors in shared stylesheets and scoped styles only`, () => {
    const css = cssSources(root, target === 'web').check.transform.handler;
    const sheet = join(root, 'src', 'theme.css');
    for (const tag of SUPPORT.elements.authoring) {
      assert.throws(() => css(`${tag} {}`, sheet), {
        message: `${sheet}:1: ${tag} is a primitive, use a class selector.`,
      });
      const rule = `@media (width > 1px) { .page > :is(.other, ${tag}:hover) { color: red } }`;
      assert.throws(() => css(rule, sheet), /use a class selector/);
      assert.doesNotThrow(() => css(rule, join(root, 'node_modules/ui/styles.css')));
      assert.doesNotThrow(() => css(rule, join(root, 'theme.web.css')));
    }
    for (const tag of ['view', 'text']) {
      assert.throws(
        () => transform(source(`<><view/><style>${tag} { color: red; }</style></>`), file),
        /use a class selector/,
      );
    }
    assert.doesNotThrow(() => css('.text, #input, [title="a view"], .scroll-view { color: red }', sheet));
  });
}

test('only app JSX references to imported primitives suggest their lowercase equivalent', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const code = `import { View as Box, List, SectionList, Pressable } from '@bake-native/octane';
      const View = memo(Box);
      function Row({ Box }) @{ <Box/> }
      export function App() @{
        <><View as={Pressable}/><Box/><List<string> data={[]}/><SectionList/></>
      }`;
    const run = (path: string, reactNativeCompat = false) =>
      builtInViews('web', lowerViews, { root, vite: { reactNativeCompat } }).transform.handler(code, path);
    run(file, true);
    run(join(root, 'node_modules/lib/App.tsrx'));
    run(join(root, 'App.web.tsrx'));
    assert.equal(warn.mock.calls.length, 0);
    run(file);
    assert.equal(warn.mock.calls.length, 1);
    assert.match(warn.mock.calls[0][0], /prefer <view> to <Box>/);
  } finally {
    warn.mockRestore();
  }
});

test('a symlinked app root recognizes resolved Vite module IDs for markup and CSS', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-linked-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'linked');
  const real = mkdtempSync(join(dir, 'project-'));
  symlinkSync(real, root, 'junction');
  const app = join(real, 'App.tsrx');
  const sheet = join(real, 'theme.css');
  writeFileSync(app, source('<view><text>Home</text></view>'));
  writeFileSync(sheet, 'view {}');
  for (const target of ['ios', 'web']) {
    const transform = builtInViews(target, lowerViews, { root }).transform.handler;
    const result = transform(source('<view><text>Home</text></view>'), realpathSync(app));
    assert.ok(result?.code.includes(target === 'web' ? '<span>Home</span>' : '<bake-text>Home</bake-text>'));
    const css = cssSources(root, target === 'web').check.transform.handler;
    assert.throws(() => css('view {}', realpathSync(sheet)), /use a class selector/);
  }
});
