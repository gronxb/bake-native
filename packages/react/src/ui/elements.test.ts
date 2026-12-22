// The Universal UI elements that web, Android and Windows draw with ui.css
// (packages/core/src/ui/ui.css). iOS and macOS draw SwiftUI instead (swift-host.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test } from 'vitest';
import { DirectHost } from '../host-target.js';
import { BottomSheet, Picker, PickerItem, Slider, Text } from './elements.js';

const css = readFileSync(new URL('../../../core/src/ui/ui.css', import.meta.url), 'utf8');
const nativeCss = css.slice(0, css.indexOf('@supports not (-bake-native: true)'));
const rule = (selector: string, source = css) => {
  const at = source.indexOf(selector + ' {');
  assert.ok(at >= 0, `ui.css has ${selector}`);
  return source.slice(at, source.indexOf('}', at));
};

test('a Text with only a fontSize gets a line that grows with it, so a Row can align its box', () => {
  // The default label is 15px on a 20px line (ui.css). A 48px label on that fixed 20px line had a
  // box as short as a small label beside it: Row alignment had nothing to move (ui-row example).
  assert.match(rule(':where(.bake-ui-text)'), /font-size: 0\.9375rem;\s+line-height: 1\.25rem;/);
  assert.equal(
    renderToStaticMarkup(h(Text, { textStyle: { fontSize: 48, fontWeight: 'bold' } }, '12')),
    `<div style="font-size:3rem;font-weight:bold;line-height:4rem" class="bake-ui-text">12</div>`,
  );
  // An explicit lineHeight wins; no textStyle keeps the stylesheet's default line.
  assert.equal(
    renderToStaticMarkup(h(Text, { textStyle: { fontSize: 22, lineHeight: 28 } }, 'Settings')),
    '<div style="font-size:1.375rem;line-height:1.75rem" class="bake-ui-text">Settings</div>',
  );
  assert.equal(renderToStaticMarkup(h(Text, null, 'min')), '<div class="bake-ui-text">min</div>');
});

test('a Text never grows past its container, so numberOfLines ends in an ellipsis at its edge', () => {
  // A Column's children are as wide as their content: a nowrap label was wider than the Column and
  // its ellipsis fell past the screen's edge, where the Host cut the text (ui-text example).
  assert.match(rule(':where(.bake-ui-text)'), /max-width: 100%;/);
  assert.match(
    rule(':where(.bake-ui-text.bake-ui-line)'),
    /overflow: hidden;\s+white-space: nowrap;\s+text-overflow: ellipsis;/,
  );
  assert.equal(
    renderToStaticMarkup(h(Text, { numberOfLines: 1 }, 'Leave the parcel')),
    '<div class="bake-ui-text bake-ui-line">Leave the parcel</div>',
  );
  assert.equal(
    renderToStaticMarkup(h(Text, { numberOfLines: 2 }, 'Leave the parcel')),
    '<div style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden" class="bake-ui-text">Leave the parcel</div>',
  );
});

test('Slider exposes its label and measures web pointer coordinates without a window global', () => {
  assert.match(renderToStaticMarkup(h(Slider, { accessibilityLabel: 'Volume' })), /aria-label="Volume"/);
  const source = readFileSync(new URL('./elements.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bwindow\.scrollX\b/);
});

test('Picker overlays its transparent menu inside the field on both native and web', () => {
  const nativeOverlay = rule('.bake-ui-picker-menu', nativeCss);
  const webOverlay = rule('select:where(.bake-ui-picker-menu)');
  for (const decl of [
    /position:\s*absolute;/,
    /left:\s*0;/,
    /top:\s*0;/,
    /width:\s*100%;/,
    /height:\s*100%;/,
    /margin:\s*0;/,
    /opacity:\s*0;/,
  ]) {
    assert.match(nativeOverlay, decl);
    assert.match(webOverlay, decl);
  }
  const html = renderToStaticMarkup(
    h(
      Picker,
      { accessibilityLabel: 'Color theme', selectedValue: 'system' },
      h(PickerItem, { label: 'System', value: 'system' }),
      h(PickerItem, { label: 'Dark mode', value: 'dark' }),
    ),
  );
  assert.equal((html.match(/class="bake-ui-picker-menu"/g) ?? []).length, 1);
  assert.match(html, /class="bake-ui-picker-menu"[^>]*aria-label="Color theme"/);
});

test('BottomSheet gives native hosts an opaque light/dark scrollable sheet surface and hides when closed', () => {
  const closed = renderToStaticMarkup(
    h(
      DirectHost.Provider,
      { value: true },
      h(BottomSheet, { isPresented: false, onIsPresentedChange: () => {}, accessibilityLabel: 'Edit name' }, 'Body'),
    ),
  );
  assert.equal(closed, '');

  const tallRows = Array.from({ length: 40 }, (_, i) => h(Text, { key: i }, `Row ${i + 1}`));
  const nativeOpen = renderToStaticMarkup(
    h(
      DirectHost.Provider,
      { value: true },
      h(
        BottomSheet,
        { isPresented: true, onIsPresentedChange: () => {}, accessibilityLabel: 'Edit name' },
        ...tallRows,
        h('button', { type: 'button' }, 'Done'),
      ),
    ),
  );
  assert.match(nativeOpen, /^<bake-modal\b/);
  assert.match(nativeOpen, /justify-content:flex-end/);
  assert.match(nativeOpen, /\bopen=""/);
  assert.match(nativeOpen, /\baria-modal="true"/);
  assert.match(nativeOpen, /\bdata-bake-listen="true"/);
  assert.match(
    nativeOpen,
    /<bake-container[^>]*\brole="dialog"[^>]*\bclass="bake-ui-sheet"[^>]*\baria-modal="true"[^>]*\baria-label="Edit name"[^>]*><bake-scroll class="bake-ui-sheet-body">[\s\S]*Row 40[\s\S]*Done[\s\S]*<\/bake-scroll><\/bake-container>/,
  );

  const webOpen = renderToStaticMarkup(
    h(
      BottomSheet,
      { isPresented: true, onIsPresentedChange: () => {}, accessibilityLabel: 'Edit name' },
      ...tallRows,
      h('button', { type: 'button' }, 'Done'),
    ),
  );
  assert.match(webOpen, /<div[^>]*\brole="dialog"[^>]*\bclass="bake-ui-sheet"[\s\S]*Row 40[\s\S]*Done/);

  const nativeSheetRule = rule('.bake-ui-sheet', nativeCss);
  assert.doesNotMatch(nativeSheetRule, /position:\s*fixed;/);
  assert.match(nativeSheetRule, /max-height:\s*90dvh;/);
  assert.match(nativeSheetRule, /border-radius:\s*20px 20px 0 0;/);
  assert.match(nativeSheetRule, /background-color:\s*#ffffff;/);
  assert.match(nativeSheetRule, /color:\s*#1c1c1e;/);
  assert.doesNotMatch(nativeCss, /\bCanvas(?:Text)?\b/);

  const nativeBodyRule = rule('.bake-ui-sheet-body', nativeCss);
  assert.match(nativeBodyRule, /overflow-y:\s*auto;/);
  assert.match(nativeBodyRule, /min-height:\s*0;/);
  assert.match(nativeBodyRule, /env\(safe-area-inset-bottom\)/);

  const darkBlock = nativeCss.slice(nativeCss.indexOf('@media (prefers-color-scheme: dark)'));
  assert.match(rule('.bake-ui-sheet', darkBlock), /background-color:\s*#1c1c1e;/);
  assert.match(rule('.bake-ui-sheet', darkBlock), /color:\s*#f2f2f7;/);

  const webCss = css.slice(css.indexOf('@supports not (-bake-native: true)'));
  const webSheetRule = rule(':where(.bake-ui-sheet)', webCss);
  assert.match(webSheetRule, /max-height:\s*90vh;/);
  assert.match(webSheetRule, /overflow-y:\s*auto;/);
  assert.match(webSheetRule, /border-radius:\s*20px 20px 0 0;/);
  assert.match(webSheetRule, /env\(safe-area-inset-bottom\)/);
});

test('Web Header adapts to dark mode via zero-specificity .bake-ui-header rules without hardcoded light inline background', () => {
  const webCss = css.slice(css.indexOf('@supports not (-bake-native: true)'));
  const lightHeader = rule(':where(.bake-ui-header)', webCss);
  assert.match(lightHeader, /background-color:\s*rgba\(249,\s*249,\s*249,\s*0\.85\);/);
  assert.match(lightHeader, /color:\s*#1d1d1f;/);

  const darkBlockAt = webCss.indexOf('@media (prefers-color-scheme: dark)');
  assert.ok(darkBlockAt >= 0, 'ui.css has dark media query');
  const darkHeader = rule(':where(.bake-ui-header)', webCss.slice(darkBlockAt));
  assert.match(darkHeader, /background-color:\s*rgba\(28,\s*28,\s*30,\s*0\.85\);/);
  assert.match(darkHeader, /color:\s*#f5f5f7;/);

  const reactNav = readFileSync(new URL('./navigation.js', import.meta.url), 'utf8');
  const octaneHeader = readFileSync(new URL('../../../octane/src/ui/header.tsrx', import.meta.url), 'utf8');
  assert.match(reactNav, /className:\s*'bake-ui-header'/);
  assert.doesNotMatch(reactNav, /rgba\(249,\s*249,\s*249/);
  assert.match(octaneHeader, /class="bake-ui-header"/);
  assert.doesNotMatch(octaneHeader, /rgba\(249,\s*249,\s*249/);
});
