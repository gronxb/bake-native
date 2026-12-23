// An app that has cascade layers and uses a ready-made part names the parts' layer (`bake-ui`), or the
// build says which line to write (`css-parts-layer`). The rules without a build; what a build makes of
// them is in ui-layer.test.ts.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { onTestFinished, test } from 'vitest';
import { type PartsLayerCheck, partsLayerFinding, partsUsedIn, withPartsLayer } from '../src/ui-parts.ts';

const example = realpathSync(resolve(import.meta.dirname, '../../../examples/react-shadcn-base/package.json'));
const tailwind = createRequire(example).resolve('@tailwindcss/postcss');
const postcss = createRequire(tailwind)('postcss');

test('the parts a module uses', () => {
  const used = (source: string) =>
    partsUsedIn(source)
      .map(({ name }) => name.replaceAll('`', ''))
      .sort();
  const cases: [string, string[]][] = [
    [`import { Switch, View } from '@bake-native/react';\n<Switch />`, ['Switch']],
    [`import { Slider as Range } from "@bake-native/octane";\n<Range />`, ['Slider']],
    [`import * as Bake from '@bake-native/react';\n<Bake.Switch /><Bake.View />`, ['Switch']],
    [
      `import Bake, { Button, type Picker, TAB_ICONS } from '@bake-native/react/ui';\n<Button />; TAB_ICONS;`,
      ['Button'],
    ],
    [`import {\n  Host,\n  Row,\n} from '@bake-native/octane/ui';\n<Host><Row /></Host>`, ['Host', 'Row']],
    [`export { Switch } from '@bake-native/react';`, ['Switch']],
    [`export * from '@bake-native/react/ui';`, ['A ready-made part']],
    [`const ui = await import('@bake-native/react/ui');`, ['A ready-made part']],
    [`import '@bake-native/core/ui.css';`, ['A ready-made part']],
    [`<input type="checkbox" onChange={() => a > b} role="switch" />`, ['<input role="switch">']],
    [`export default () => <view><switch value /><slider /></view>;`, ['<slider>', '<switch>']],
    [`<svg><switch><g /></switch></svg>; if (at <slider.max) {}`, []],
    // Not a part of ours, not in the output, or not code.
    [`import { View } from '@bake-native/react';\nexport function Switch() { return <View role="switch" />; }`, []],
    [`import { Switch } from './switch';\nimport { View } from '@bake-native/react';\n<Switch /><View />`, []],
    [`import type { Switch } from '@bake-native/react';\nlet a: typeof Switch;`, []],
    [`import { Button } from '@bake-native/react/ui';`, []],
    [`// import { Switch } from '@bake-native/react'; <Switch />\n/* <Switch /> */`, []],
    [`import { Header } from '@bake-native/react-router';\n<Header />`, []],
  ];
  assert.deepEqual(
    cases.map(([source]) => [source, used(source)]),
    cases,
  );
});

test("the parts' layer goes between the reset and the app's own classes", () => {
  const cases: [string, string | null][] = [
    ['theme, base, components, utilities', 'theme, base, bake-ui, components, utilities'],
    ['theme, preflight, base', 'theme, preflight, base, bake-ui'],
    ['reset, mine, utilities', 'reset, bake-ui, mine, utilities'],
    ['mine, components', 'mine, bake-ui, components'],
    ['base', 'base, bake-ui'],
    ['mine, yours', null],
    ['utilities, base', null],
  ];
  assert.deepEqual(
    cases.map(([names]) => [names, withPartsLayer(names.split(', '))]),
    cases.map(([names, line]) => [names, line && `@layer ${line};`]),
  );
});

const PART = `import { Switch } from '@bake-native/react';\nexport default () => <Switch />;\n`;
function finding(css: string, more: Partial<PartsLayerCheck> = {}, source = PART) {
  const root = mkdtempSync(join(tmpdir(), 'bake-ui-parts-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const files = { 'styles.css': css, 'App.tsx': source };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
  return partsLayerFinding({
    root,
    postcss,
    native: false,
    sheets: [{ path: join(root, 'styles.css'), css }],
    modules: [join(root, 'App.tsx')],
    has: () => true,
    ...more,
  });
}

test('the error names the stylesheet, the part and the line for this app', () => {
  assert.deepEqual(finding('/* @layer no; */\n  @layer theme,\n base, components, utilities;\n'), {
    file: 'styles.css',
    line: 2,
    column: 3,
    id: 'css-parts-layer',
    message:
      "`Switch` needs the cascade layer `bake-ui`, and this app does not say where that layer is: a reset in one of the app's layers would remove the look. Write this line at the top of this stylesheet, in place of `@layer theme, base, components, utilities;`: `@layer theme, base, bake-ui, components, utilities;` (css-parts-layer).",
  });
  // No order to complete: the line goes above everything.
  const block = finding('.app { color: red; }\n@layer base { * { margin: 0; } }')!;
  assert.deepEqual([block.line, block.column], [1, 1]);
  assert.match(block.message, /this stylesheet: `@layer base, bake-ui;`/);
});

test('an order that cannot be read is said, with the general line', () => {
  for (const css of [
    '@layer mine, yours;',
    '@layer { * { margin: 0; } }',
    '@media print { @layer base { * { margin: 0; } } }',
  ])
    assert.match(
      finding(css)!.message,
      /cannot be read from the names of the app's layers.*for example `@layer theme, base, bake-ui, components, utilities;`/,
      css,
    );
  assert.match(
    finding('@layer { * { margin: 0; } }\n@layer bake-ui;')!.message,
    /its place in the order is not certain.*`@layer theme, base, bake-ui, components, utilities;`/,
  );
});

test('no error without a layer, with the name, and without a part in the output', () => {
  assert.equal(finding('.app { color: red; }'), null);
  assert.equal(finding('@layer theme, base, bake-ui, components;'), null);
  assert.equal(
    finding('@supports not (-bake-native: true) { @layer preflight { a { color: red; } } }\n@layer bake-ui;'),
    null,
  );
  assert.equal(finding('@layer base;', {}, 'export default () => null;'), null);
  assert.equal(finding('@layer base;', { has: () => false }), null);
  // A layer only the other target has.
  assert.equal(
    finding('@supports not (-bake-native: true) { @layer base { a { color: red; } } }', { native: true }),
    null,
  );
});
