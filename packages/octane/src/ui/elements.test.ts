import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';

const source = readFileSync(new URL('./elements.tsrx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../../core/src/ui/ui.css', import.meta.url), 'utf8');
const nativeCss = css.slice(0, css.indexOf('@supports not (-bake-native: true)'));

test('Octane BottomSheet attaches bake-ui-sheet to both web dialog and native bake-modal', () => {
  const sheetBlock = source.slice(source.indexOf('export function BottomSheet'));
  assert.match(sheetBlock, /<div role="dialog" class="bake-ui-sheet"/);
  assert.match(sheetBlock, /<bake-modal role="dialog" class="bake-ui-sheet" open=\{true\} aria-modal="true"/);
  assert.match(nativeCss, /\.bake-ui-sheet\s*\{[\s\S]*background-color:\s*#ffffff;/);
});
