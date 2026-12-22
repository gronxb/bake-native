import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';

const source = readFileSync(new URL('./elements.tsrx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../../core/src/ui/ui.css', import.meta.url), 'utf8');
const nativeCss = css.slice(0, css.indexOf('@supports not (-bake-native: true)'));

test('Octane BottomSheet anchors native sheet to bottom via Modal and scrollable body', () => {
  const sheetBlock = source.slice(source.indexOf('export function BottomSheet'));
  assert.match(sheetBlock, /<Modal visible=\{props\.isPresented\}/);
  assert.match(sheetBlock, /onRequestClose=\{dismiss\} onPressOutside=\{dismiss\}/);
  assert.match(sheetBlock, /style=\{\{ justifyContent: 'flex-end' \}\}/);
  assert.match(sheetBlock, /<div role="dialog" class="bake-ui-sheet"/);
  assert.match(sheetBlock, /<bake-container role="dialog" class="bake-ui-sheet" aria-modal="true"/);
  assert.match(sheetBlock, /<bake-scroll class="bake-ui-sheet-body">\{props\.children\}<\/bake-scroll>/);
  assert.match(nativeCss, /\.bake-ui-sheet\s*\{[\s\S]*border-radius:\s*20px 20px 0 0;/);
  assert.match(nativeCss, /\.bake-ui-sheet\s*\{[\s\S]*max-height:\s*90dvh;/);
  assert.doesNotMatch(nativeCss, /\.bake-ui-sheet\s*\{[^}]*position:\s*fixed;/);
  assert.match(nativeCss, /\.bake-ui-sheet-body\s*\{[\s\S]*overflow-y:\s*auto;/);
  assert.match(nativeCss, /\.bake-ui-sheet-body\s*\{[\s\S]*env\(safe-area-inset-bottom\)/);
});
