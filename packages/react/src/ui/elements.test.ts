// The Universal UI elements that web, Android and Windows draw with ui.css
// (packages/core/src/ui/ui.css). iOS and macOS draw SwiftUI instead (swift-host.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test, vi } from 'vitest';
import { DirectHost } from '../host-target.js';
import { reactRenderer } from '../native-reconciler.js';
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

test('a hidden Text with a line clamp has no inline display that would show it', () => {
  assert.equal(
    renderToStaticMarkup(h(Text, { numberOfLines: 2, hidden: true }, 'Leave the parcel')),
    '<div hidden="" class="bake-ui-text">Leave the parcel</div>',
  );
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
    '<div style="overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical" class="bake-ui-text">Leave the parcel</div>',
  );
});

test('Slider exposes its label and measures web pointer coordinates without a window global', () => {
  assert.match(renderToStaticMarkup(h(Slider, { accessibilityLabel: 'Volume' })), /aria-label="Volume"/);
  const source = readFileSync(new URL('./elements.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\bwindow\.scrollX\b/);
});

test('Slider forwards style and class/className cleanly on Web and Native without clobbering internal classes', () => {
  const webDefault = renderToStaticMarkup(h(Slider, { value: 0.5 }));
  assert.match(webDefault, /^<div class="bake-ui-slider" role="slider"/);
  assert.doesNotMatch(webDefault, /^<div[^>]*\bstyle=/);
  assert.match(webDefault, /class="bake-ui-slider-fill" style="width:50%"/);
  assert.match(webDefault, /class="bake-ui-slider-thumb" style="left:50%"/);

  const webStyled = renderToStaticMarkup(
    h(Slider, {
      value: 0.5,
      disabled: true,
      className: 'custom-slider',
      class: 'extra-cls',
      style: { width: '100%', marginTop: 8 },
    }),
  );
  assert.match(
    webStyled,
    /^<div class="bake-ui-slider bake-ui-disabled custom-slider extra-cls" style="width:100%;margin-top:8px" role="slider"/,
  );
  assert.match(webStyled, /class="bake-ui-slider-fill" style="width:50%"/);
  assert.match(webStyled, /class="bake-ui-slider-thumb" style="left:50%"/);

  const nativeDefault = renderToStaticMarkup(h(DirectHost.Provider, { value: true }, h(Slider, { value: 0.5 })));
  assert.match(nativeDefault, /^<bake-slider class="bake-ui-range"/);
  assert.doesNotMatch(nativeDefault, /\bstyle=/);

  const nativeStyled = renderToStaticMarkup(
    h(
      DirectHost.Provider,
      { value: true },
      h(Slider, {
        value: 0.5,
        className: 'custom-slider',
        class: 'extra-cls',
        style: { width: '100%' },
      }),
    ),
  );
  assert.match(nativeStyled, /^<bake-slider class="bake-ui-range custom-slider extra-cls" style="width:100%"/);

  const controlsCss = readFileSync(new URL('../../../core/src/controls.css', import.meta.url), 'utf8');
  const sharedControls = controlsCss.slice(0, controlsCss.indexOf('@supports not (-bake-native: true)'));
  assert.match(sharedControls, /:where\(\.bake-ui-slider\)\s*\{[^}]*width:\s*160px;[^}]*height:\s*28px;/);
  assert.match(
    sharedControls,
    /:where\(\.bake-ui-range\)\s*\{[^}]*flex:\s*none;[^}]*width:\s*160px;[^}]*height:\s*28px;[^}]*margin:\s*0;/,
  );
});

test('React CssSlider remaps 25% and 75% track taps accurately after dynamic width changes via onLayout and getBoundingClientRect', async () => {
  try {
    for (const mode of ['web', 'windows', 'mac'] as const) {
      vi.resetModules();
      vi.stubGlobal('__BAKE_TARGET__', mode);
      const { DirectHost: TargetDirectHost } = await import('../host-target.js');
      const { Slider: TargetSlider } = await import('./elements.js');
      const commands: any[] = [];
      const root = reactRenderer.createRoot({
        id: 'native',
        events: { classify: (prop: string) => ({ type: prop.slice(2).toLowerCase(), priority: 'discrete' }) },
        updates: { classify: () => 'update' },
        getPublicInstance: (_: unknown, id: number) => ({ id }),
        prepareBatch: (_: unknown, batch: { commands: any[] }) => ({ apply: () => commands.push(...batch.commands) }),
      });
      const values: number[] = [];
      const isNative = mode !== 'web';
      function Harness({ value }: { value: number }) {
        return h(
          TargetDirectHost.Provider,
          { value: isNative },
          h(TargetSlider, {
            value,
            min: 0,
            max: 100,
            step: 5,
            style: { width: '100%' },
            onValueChange: (next: number) => values.push(next),
          }),
        );
      }
      const renderAt = (value: number) => root.render(Harness, { value });
      const listenerId = (type: string) => {
        const ev = [...commands].reverse().find((c) => c.op === 'event' && c.type === type);
        assert.ok(ev, `${mode} registers ${type}`);
        return ev.listener.id;
      };

      let currentRect = { left: 16, top: 40, width: 288, height: 28 };
      try {
        renderAt(50);
        const sliderCreate = commands.find((c) => c.op === 'create');
        assert.equal(sliderCreate.type, isNative ? 'bake-container' : 'div');
        assert.equal(sliderCreate.props.className, 'bake-ui-slider');
        assert.equal(
          commands.some((c) => c.op === 'event' && c.type === 'layout'),
          false,
          `${mode} CssSlider must not mix onLayout with pointer coordinates`,
        );

        const pointerDown = (clientX: number, scrollX = 0) => {
          root.dispatchEvent(listenerId('pointerdown'), {
            pointerId: 1,
            pageX: clientX + scrollX,
            clientX,
            currentTarget: { getBoundingClientRect: () => currentRect },
          });
        };

        // 1) Initial wide track (window x=16, width=288)
        pointerDown(16 + 288 * 0.25);
        assert.equal(values.at(-1), 25);
        renderAt(25);
        pointerDown(16 + 288 * 0.75);
        assert.equal(values.at(-1), 75);
        renderAt(75);

        // 2) Resized narrow track (window x=16, width=168)
        currentRect = { left: 16, top: 40, width: 168, height: 28 };
        pointerDown(16 + 168 * 0.25);
        assert.equal(values.at(-1), 25);
        renderAt(25);
        pointerDown(16 + 168 * 0.75);
        assert.equal(values.at(-1), 75);
        renderAt(75);

        // 3) Offset root below opaque header (window origin (24, 186)) + horizontal scroll (50)
        currentRect = { left: 34, top: 226, width: 240, height: 28 };
        pointerDown(34 + 240 * 0.25, 50);
        assert.equal(values.at(-1), 25);
      } finally {
        root.dispose?.();
      }
    }
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

test('macOS Universal UI Slider shares CssSlider both outside and inside Host while iOS keeps SwiftUI/RangeSlider', async () => {
  try {
    vi.stubGlobal('__BAKE_TARGET__', 'mac');
    vi.resetModules();
    const macUi = await import('./index.js');
    const macOutside = renderToStaticMarkup(
      h(DirectHost.Provider, { value: true }, h(macUi.Slider, { accessibilityLabel: 'Volume', value: 0.4 })),
    );
    const macInside = renderToStaticMarkup(
      h(
        DirectHost.Provider,
        { value: true },
        h(macUi.Host, null, h(macUi.Slider, { accessibilityLabel: 'Volume', value: 0.4 })),
      ),
    );
    const macSwiftUi = await import('./swift-ui/index.js');
    const macDirectSwift = renderToStaticMarkup(
      h(
        DirectHost.Provider,
        { value: true },
        h(macSwiftUi.Host, null, h(macSwiftUi.Slider, { label: 'Volume', value: 0.4 })),
      ),
    );
    assert.match(macOutside, /^<bake-container\b[^>]*class="bake-ui-slider"[^>]*role="slider"/);
    assert.match(macInside, /<bake-container\b[^>]*class="bake-ui-slider"[^>]*role="slider"/);
    assert.match(macDirectSwift, /<bake-container\b[^>]*class="bake-ui-slider"[^>]*role="slider"/);
    assert.doesNotMatch(macInside, /<swiftui-slider\b|<bake-slider\b/);
    assert.doesNotMatch(macDirectSwift, /<swiftui-slider\b|<bake-slider\b/);

    vi.stubGlobal('__BAKE_TARGET__', 'ios');
    vi.resetModules();
    const iosUi = await import('./index.js');
    const iosOutside = renderToStaticMarkup(
      h(DirectHost.Provider, { value: true }, h(iosUi.Slider, { accessibilityLabel: 'Volume', value: 0.4 })),
    );
    const iosInside = renderToStaticMarkup(
      h(
        DirectHost.Provider,
        { value: true },
        h(iosUi.Host, null, h(iosUi.Slider, { accessibilityLabel: 'Volume', value: 0.4 })),
      ),
    );
    assert.match(iosOutside, /^<bake-slider\b/);
    assert.match(iosInside, /<swiftui-slider\b/);
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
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

test('Picker puts the class of the app on its field on web and native, as in Octane', () => {
  const field = (native: boolean) =>
    renderToStaticMarkup(
      h(
        DirectHost.Provider,
        { value: native },
        h(Picker, { class: 'chosen', selectedValue: 'a' }, h(PickerItem, { label: 'A', value: 'a' })),
      ),
    );
  assert.match(field(false), /^<div class="bake-ui-picker chosen"/);
  assert.match(field(true), /^<bake-container class="bake-ui-picker chosen"/);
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
  const octaneHeader = readFileSync(new URL('../../../octane/src/ui/css-header.tsrx', import.meta.url), 'utf8');
  assert.match(reactNav, /className:\s*'bake-ui-header'/);
  assert.doesNotMatch(reactNav, /rgba\(249,\s*249,\s*249/);
  assert.match(octaneHeader, /class="bake-ui-header"/);
  assert.doesNotMatch(octaneHeader, /rgba\(249,\s*249,\s*249/);
});
