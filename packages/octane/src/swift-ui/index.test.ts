import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { compile } from 'octane/compiler';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '../../../..');
const octaneSwiftUiPath = join(here, 'index.tsrx');
const reactSwiftUiPath = join(repo, 'packages/react/src/ui/swift-ui/index.js');
const reactSwiftUiTypesPath = join(repo, 'packages/react/src/ui/swift-ui/index.d.ts');

test('Octane ./ui/swift-ui compiles cleanly and wires ContextMenu compound slots and native tags', () => {
  const source = readFileSync(octaneSwiftUiPath, 'utf8');
  const { code } = compile(source, octaneSwiftUiPath, { mode: 'client', hmr: false });

  for (const tag of [
    'swiftui-contextmenu',
    'swiftui-contextmenutrigger',
    'swiftui-contextmenuitems',
    'swiftui-contextmenupreview',
  ]) {
    assert.ok(code.includes(tag), `compiled Octane SwiftUI should emit <${tag}>`);
  }

  assert.match(code, /ContextMenu\.Trigger\s*=\s*ContextMenuTrigger/);
  assert.match(code, /ContextMenu\.Items\s*=\s*ContextMenuItems/);
  assert.match(code, /ContextMenu\.Preview\s*=\s*ContextMenuPreview/);
});

test('Octane Web ContextMenu mounts preview and items inside one overlay with empty-items and stopPropagation guards', () => {
  const source = readFileSync(octaneSwiftUiPath, 'utf8');
  assert.ok(
    source.includes(
      '.sui-contextmenu-overlay>:not(.sui-contextmenu-preview):not(.sui-contextmenu-items){display:none}',
    ),
  );
  assert.ok(source.includes('.sui-contextmenu-preview{order:0;'));
  assert.ok(source.includes('.sui-contextmenu-items{order:1;'));
  assert.ok(source.includes('if (itemGroups.current.size === 0) return;'));
  assert.ok(source.includes('e.stopPropagation();'));
  assert.ok(source.includes("if (e.key === 'Escape') setOpen(false);"));
  assert.ok(source.includes("phase: 'overlay'"));
});

test('React and Octane ./ui/swift-ui export the same ContextMenu symbols', () => {
  const octaneSource = readFileSync(octaneSwiftUiPath, 'utf8');
  const reactSource = readFileSync(reactSwiftUiPath, 'utf8');
  const reactTypes = readFileSync(reactSwiftUiTypesPath, 'utf8');

  for (const symbol of ['ContextMenu', 'ContextMenuTrigger', 'ContextMenuItems', 'ContextMenuPreview']) {
    assert.ok(octaneSource.includes(`export function ${symbol}`), `Octane should export ${symbol}`);
    assert.ok(reactSource.includes(`export const ${symbol}`), `React should export ${symbol}`);
    assert.ok(reactTypes.includes(`export const ${symbol}`), `React types should declare ${symbol}`);
  }
});
