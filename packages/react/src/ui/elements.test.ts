// The Universal UI elements that web, Android, macOS and Windows draw with ui.css
// (packages/core/src/ui/ui.css). Inside a Host, iOS draws SwiftUI instead (swift-host.js).
import { TAB_ICONS } from '@bake-native/core/host';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { test, vi } from 'vitest';
import { stepThroughFields } from '../../../core/test/text-field-focus.ts';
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

test('Slider passes aria-hidden on to its host element on every target, also through a spread', async () => {
  const props = { value: 0.5, accessibilityLabel: 'Volume' };
  try {
    for (const target of ['web', 'windows', 'mac', 'ios', 'android']) {
      vi.resetModules();
      vi.stubGlobal('__BAKE_TARGET__', target);
      const { DirectHost: Native } = await import('../host-target.js');
      const { Slider: TargetSlider } = await import('./elements.js');
      const host = (more: object) => {
        const page = h(Native.Provider, { value: target !== 'web' }, h(TargetSlider, { ...props, ...more }));
        return /^<[^>]*>/.exec(renderToStaticMarkup(page))![0];
      };
      for (const value of [true, 'true']) assert.match(host({ 'aria-hidden': value }), / aria-hidden="true"/, target);
      for (const value of [false, 'false'])
        assert.match(host({ 'aria-hidden': value }), / aria-hidden="false"/, target);
      for (const more of [{}, { 'aria-hidden': undefined }]) assert.doesNotMatch(host(more), /aria-hidden/, target);
      assert.match(host({ 'aria-hidden': true }), / aria-label="Volume"/, target);
    }
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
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
    assert.match(macOutside, /^<bake-container\b[^>]*class="bake-ui-slider"[^>]*role="slider"/);
    assert.match(macInside, /<bake-container\b[^>]*class="bake-ui-slider"[^>]*role="slider"/);
    assert.doesNotMatch(macInside, /<swiftui-slider\b|<bake-slider\b/);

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

test('a Host on macOS holds the shared elements, with their names and states, and no SwiftUI element', async () => {
  try {
    const page = async (target: string) => {
      vi.stubGlobal('__BAKE_TARGET__', target);
      vi.resetModules();
      const ui = await import('./index.js');
      return renderToStaticMarkup(
        h(
          ui.Host,
          { matchContents: true },
          h(
            ui.Column,
            { spacing: 8 },
            h(ui.Row, null, h(ui.Text, null, 'Settings'), h(ui.Spacer, { flexible: true })),
            h(ui.Switch, { label: 'Wi-Fi', value: true, onValueChange() {} }),
            h(ui.Checkbox, { label: 'Terms', value: false, disabled: true, onValueChange() {} }),
            h(ui.Button, { label: 'Save', onPress() {} }),
            h(ui.TextInput, { accessibilityLabel: 'Name', defaultValue: 'Kim' }),
            h(
              ui.Picker,
              { accessibilityLabel: 'Theme', selectedValue: 'dark' },
              h(ui.PickerItem, { label: 'Dark', value: 'dark' }),
            ),
          ),
        ),
      );
    };
    const mac = await page('mac');
    assert.doesNotMatch(mac, /<swiftui-/);
    assert.equal(mac, await page('windows'), 'macOS and Windows render the same elements');
    // The opening tag that has `text`.
    const tag = (text: string) => (mac.match(/<[^>]+>/g) ?? []).find((t) => t.includes(text)) ?? '';
    assert.match(tag('role="switch"'), /aria-checked="true"/);
    assert.match(tag('role="switch"'), /aria-label="Wi-Fi"/);
    assert.match(tag('role="checkbox"'), /aria-disabled="true"/);
    assert.match(tag('role="checkbox"'), /aria-label="Terms"/);
    assert.match(tag('role="button"'), /^<bake-container\b/);
    assert.match(tag('aria-label="Name"'), /^<bake-textinput\b/);
    assert.match(tag('aria-label="Theme"'), /^<bake-custom\b/);

    assert.match(await page('ios'), /<swiftui-host\b/);
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

test('A multiline TextInput gives its rows by the name of HTML on every target', async () => {
  try {
    for (const target of ['web', 'windows', 'mac', 'android', 'ios']) {
      vi.stubGlobal('__BAKE_TARGET__', target);
      vi.resetModules();
      const { TextInput } = await import('./index.js');
      const field = (props: object) => renderToStaticMarkup(h(TextInput, props));
      const tag = target === 'web' ? 'textarea' : 'bake-textinput';
      // The core sizes a text area by `rows`, as a browser does; no target reads another name.
      assert.match(field({ multiline: true, rows: 3 }), new RegExp(`^<${tag} [^>]*\\brows="3"`), target);
      for (const props of [{ multiline: true, rows: 3 }, { multiline: true }, {}])
        assert.doesNotMatch(field(props), /numberoflines/i, target);
      assert.doesNotMatch(field({ multiline: true }), /\brows=/, target);
    }
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

test('KeyboardController reaches the text fields inside a Host on macOS', async () => {
  try {
    vi.stubGlobal('__BAKE_TARGET__', 'mac');
    vi.resetModules();
    const { DirectHost: MacHost } = await import('../host-target.js');
    const { Column, Host, TextInput } = await import('./index.js');
    const commands: any[] = [];
    const root = reactRenderer.createRoot({
      id: 'native',
      events: { classify: (name: string) => ({ type: name.slice(2).toLowerCase(), priority: 'discrete' }) },
      updates: { classify: () => 'update' },
      getPublicInstance: (_: unknown, id: number) => ({ id }),
      prepareBatch: (_: unknown, batch: { commands: any[] }) => ({ apply: () => commands.push(...batch.commands) }),
    });
    const Fields = () =>
      h(
        MacHost.Provider,
        { value: true },
        h(
          Host,
          null,
          h(
            Column,
            { spacing: 8 },
            h(TextInput, { accessibilityLabel: 'Name' }),
            h(TextInput, { accessibilityLabel: 'City' }),
          ),
        ),
      );
    root.render(Fields, {});
    try {
      stepThroughFields(commands, 'macos', ['Name', 'City']);
    } finally {
      root.dispose();
    }
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

test('a Host on iOS lets SwiftUI measure its width with `matchContents` only', async () => {
  vi.stubGlobal('__BAKE_TARGET__', 'ios');
  vi.resetModules();
  try {
    const ui = await import('./index.js');
    // What the element gets: markup would hide a `false`, which means "do not measure" to the iOS host.
    const swiftHost = (props: { matchContents?: boolean }) => {
      const box = ui.Host(props) as ReactElement<{ children: ReactElement<{ matchContents?: boolean }> }>;
      return box.props.children.props;
    };
    assert.equal(swiftHost({ matchContents: true }).matchContents, true);
    assert.equal(swiftHost({ matchContents: false }).matchContents, undefined);
    assert.equal(swiftHost({}).matchContents, undefined);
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

test('Shared CSS Header and TabBar cover web, macOS, and Windows with dark mode, subtitle, heading role, and keyboard activation', async () => {
  // One definition for every target (core's ui-bars.test.ts), after the two blocks of one side each.
  const bars = css.slice(css.indexOf('/* Header and tab bar on web, macOS and Windows'));
  const lightHeader = rule(':where(.bake-ui-header)', bars);
  assert.match(lightHeader, /position:\s*sticky;/);
  assert.match(lightHeader, /background-color:\s*rgba\(249,\s*249,\s*249,\s*0\.85\);/);
  assert.match(lightHeader, /backdrop-filter:\s*blur\(20px\);/);
  assert.match(lightHeader, /color:\s*#1d1d1f;/);
  const tabBar = rule(':where(.bake-ui-tabbar)', bars);
  assert.match(tabBar, /position:\s*fixed;/);
  assert.match(tabBar, /z-index:\s*900;/);

  const darkBlockAt = bars.indexOf('@media (prefers-color-scheme: dark)');
  assert.ok(darkBlockAt >= 0, 'ui.css has dark media query');
  const darkHeader = rule(':where(.bake-ui-header)', bars.slice(darkBlockAt));
  assert.match(darkHeader, /background-color:\s*rgba\(28,\s*28,\s*30,\s*0\.85\);/);
  assert.match(darkHeader, /color:\s*#f5f5f7;/);

  try {
    for (const target of ['web', 'mac', 'windows'] as const) {
      vi.stubGlobal('__BAKE_TARGET__', target);
      vi.resetModules();
      const { Header, TabBar } = await import('./navigation.js');
      const isWeb = target === 'web';
      const inlineHtml = renderToStaticMarkup(
        h(Header, {
          title: 'Contacts',
          subtitle: '2 starred',
          rightItems: [{ id: 'star', systemImage: 'star.fill', badge: 2 }],
        }),
      );
      assert.match(inlineHtml, isWeb ? /^<header\b/ : /^<bake-container\b/);
      assert.match(inlineHtml, /class="bake-ui-header"/);
      assert.match(inlineHtml, /role="banner"/);
      assert.match(inlineHtml, /role="heading"[^>]*aria-level="1"[^>]*>Contacts</);
      assert.match(inlineHtml, /class="bake-ui-header-subtitle">2 starred</);
      assert.match(inlineHtml, /aria-label="star"/);
      assert.match(inlineHtml, /class="bake-ui-header-badge"[^>]*aria-hidden="true">2</);
      if (!isWeb) {
        assert.match(inlineHtml, /role="button"[^>]*tab[Ii]ndex="0"/);
        assert.doesNotMatch(inlineHtml, /\btitle=/);
      }

      // The height is the shared number, whatever the bar contains.
      assert.match(inlineHtml, /^<[^>]*style="height:44px"/);

      // largeTitle or missing subtitle omits subtitle element completely (zero height change).
      const largeHtml = renderToStaticMarkup(h(Header, { title: 'Contacts', subtitle: '2 starred', largeTitle: true }));
      assert.doesNotMatch(largeHtml, /bake-ui-header-subtitle/);
      assert.match(largeHtml, /^<[^>]*style="height:56px"/);
      const plainHtml = renderToStaticMarkup(h(Header, { title: 'Contacts' }));
      assert.doesNotMatch(plainHtml, /bake-ui-header-subtitle/);

      // Transparent header adds transparent & no-shadow classes with no forced white color.
      const trHtml = renderToStaticMarkup(h(Header, { title: 'Hero', transparent: true }));
      assert.match(trHtml, /class="bake-ui-header bake-ui-header-transparent bake-ui-header-no-shadow"/);

      const tabHtml = renderToStaticMarkup(
        h(TabBar, {
          tabs: [
            { id: 'home', title: 'Home', icon: 'home' },
            { id: 'locked', title: 'Locked', icon: 'star', disabled: true },
          ],
          selected: 'home',
        }),
      );
      assert.match(tabHtml, /class="bake-ui-tabbar"[^>]*role="tablist"/);
      assert.match(tabHtml, /role="tab"[^>]*tab[Ii]ndex="0"[^>]*aria-selected="true"/);
      assert.match(tabHtml, /role="tab"[^>]*tab[Ii]ndex="-1"[^>]*aria-selected="false"[^>]*aria-disabled="true"/);
    }

    for (const target of ['ios', 'android'] as const) {
      vi.stubGlobal('__BAKE_TARGET__', target);
      vi.resetModules();
      const { Header, TabBar } = await import('./navigation.js');
      assert.match(renderToStaticMarkup(h(Header, { title: 'Home' })), /^<bake-header\b/);
      assert.match(
        renderToStaticMarkup(h(TabBar, { tabs: [{ id: 'a', title: 'A', icon: 'home' }], selected: 'a' })),
        /^<bake-tabbar\b/,
      );
    }
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

test('The CSS tab bar draws every tab symbol, at rest and selected, and none for an unknown name', async () => {
  // symbol -> [path at rest, path when selected], as TAB_ICONS pairs them.
  const symbols = new Map(
    Object.values<string[]>(TAB_ICONS).flatMap((row) => row.slice(0, 2).map((name) => [name, row.slice(2)] as const)),
  );
  assert.equal(symbols.size, 26);
  try {
    for (const target of ['web', 'mac', 'windows']) {
      vi.stubGlobal('__BAKE_TARGET__', target);
      vi.resetModules();
      const { TabBar } = await import('./navigation.js');
      const paths = (systemImage: string) => {
        const tabs = [
          { id: 'rest', title: 'Rest', systemImage },
          { id: 'selected', title: 'Selected', systemImage },
        ];
        const html = renderToStaticMarkup(h(TabBar, { tabs, selected: 'selected' }));
        return [...html.matchAll(/<path d="([^"]*)"/g)].map((m) => m[1]);
      };
      for (const [name, want] of symbols) assert.deepEqual(paths(name), want, `${target} ${name}`);
      assert.deepEqual(paths('sparkles'), ['', ''], target);
    }
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

test('A badge of the CSS bars is the description of its button or tab, exactly when it is drawn', async () => {
  try {
    for (const target of ['web', 'mac', 'windows']) {
      vi.stubGlobal('__BAKE_TARGET__', target);
      vi.resetModules();
      const { Header, TabBar } = await import('./navigation.js');
      for (const [badge, text] of [
        [3, '3'],
        [0, '0'],
        ['new', 'new'],
        ['', undefined],
        [null, undefined],
        [undefined, undefined],
      ] as const) {
        // One button with a symbol and one with text.
        const items = [
          { id: 'star', systemImage: 'star.fill', badge },
          { id: 'clear', title: 'Clear', badge },
        ];
        const tabs = [{ id: 'inbox', title: 'Inbox', icon: 'inbox', badge }];
        for (const [bar, owner, badgeClass, count] of [
          [
            h(Header, { title: 'Contacts', leftItems: items, rightItems: items }),
            'bake-ui-header-item',
            'bake-ui-header-badge',
            4,
          ],
          [h(TabBar, { tabs, selected: 'inbox' }), 'bake-ui-tab', 'bake-ui-badge', 1],
        ] as const) {
          const tags = renderToStaticMarkup(bar).match(/<[^/][^>]*>[^<]*/g) ?? [];
          const has = (name: string) => tags.filter((tag) => new RegExp(`class="(?:[^"]* )?${name}[ "]`).test(tag));
          const at = `${target} ${owner} ${JSON.stringify(badge)}`;
          const descriptions = has(owner).map((tag) => /aria-description="([^"]*)"/.exec(tag)?.[1]);
          assert.deepEqual(descriptions, Array(count).fill(text), at);
          const badges = has(badgeClass).map((tag) => /aria-hidden="true">(.*)$/.exec(tag)?.[1]);
          assert.deepEqual(badges, Array(text === undefined ? 0 : count).fill(text), at);
        }
      }
    }
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

test('A tab of the CSS tab bar shows the text of its badge, and a tab without one draws nothing for it', async () => {
  const tabs = [
    { id: 'inbox', title: 'Inbox', badge: 3 },
    { id: 'home', title: 'Home' },
  ];
  try {
    for (const target of ['web', 'mac', 'windows']) {
      vi.stubGlobal('__BAKE_TARGET__', target);
      vi.resetModules();
      const { TabBar } = await import('./navigation.js');
      const html = renderToStaticMarkup(h(TabBar, { tabs, selected: 'home' }));
      const texts = [...html.matchAll(/>([^<]+)</g)].map((m) => m[1]);
      assert.deepEqual(texts, ['Inbox', '3', 'Home'], target);
    }
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

/** Runs `check` with the CSS bars of each target that draws them. */
async function eachCssBar(check: (target: string, ui: any) => void) {
  try {
    for (const target of ['web', 'mac', 'windows']) {
      vi.stubGlobal('__BAKE_TARGET__', target);
      vi.resetModules();
      check(target, await import('./navigation.js'));
    }
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
}
const tagOf = (html: string, name: string) => {
  const tag = html.match(/<[^/][^>]*>/g)?.find((t) => new RegExp(`class="(?:[^"]* )?${name}[ "]`).test(t));
  assert.ok(tag, `the bar draws ${name}`);
  return tag;
};

test('The title of the CSS header is a heading only when there is one, and keeps its place without', () =>
  eachCssBar((target, { Header }) => {
    for (const [title, heading] of [
      ['Contacts', true],
      [undefined, false],
      [null, false],
      ['', false],
      ['  ', false],
    ] as const) {
      const tag = tagOf(
        renderToStaticMarkup(h(Header, { title, rightItems: [{ id: 'done', title: 'Done' }] })),
        'bake-ui-header-title',
      );
      const at = `${target} ${JSON.stringify(title)}`;
      assert.equal(tag.includes('role="heading"'), heading, at);
      assert.equal(tag.includes('aria-level="1"'), heading, at);
    }
  }));

test('An empty color of the CSS tab bar is the default color, as a missing one', () =>
  eachCssBar((target, { TabBar }) => {
    const tabs = [
      { id: 'home', icon: 'home' },
      { id: 'inbox', icon: 'inbox' },
    ];
    const bar = (tintColor?: string, inactiveTintColor?: string) =>
      renderToStaticMarkup(h(TabBar, { tabs, selected: 'home', tintColor, inactiveTintColor }));
    assert.match(bar(), /fill="#007aff".*fill="#8e8e93"/, target);
    assert.equal(bar('', ''), bar(), target);
    assert.match(bar('#0f766e', '#334155'), /fill="#0f766e".*fill="#334155"/, target);
  }));

test('A tab of the CSS tab bar without a title is named by its id', () =>
  eachCssBar((target, { TabBar }) => {
    const html = renderToStaticMarkup(h(TabBar, { tabs: [{ id: 'profile', icon: 'person' }] }));
    assert.match(tagOf(html, 'bake-ui-tab'), /aria-label="profile"/, target);
    assert.match(html, /bake-ui-tab-label">profile</, target);
  }));

/** A root that keeps the host commands, with the listeners of each element. */
function commandRoot() {
  const commands: any[] = [];
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (prop: string) => ({ type: prop.slice(2).toLowerCase(), priority: 'discrete' }) },
    updates: { classify: () => 'update' },
    getPublicInstance: (_: unknown, id: number) => ({ id }),
    prepareBatch: (_: unknown, batch: { commands: any[] }) => ({ apply: () => commands.push(...batch.commands) }),
  });
  return { root, commands };
}

test('A disabled button of the CSS header takes no press, and an enabled one gives its id', () =>
  eachCssBar((target, { Header }) => {
    const { root, commands } = commandRoot();
    const pressed: string[] = [];
    try {
      root.render(Header, {
        title: 'Contacts',
        leftItems: [{ id: 'add', title: 'Add', disabled: true }],
        rightItems: [{ id: 'star', title: 'Star' }],
        onItemPress: (id: string) => pressed.push(id),
      });
      const [add, star] = commands.filter(
        (c) => c.op === 'create' && c.props.className?.split(' ').includes('bake-ui-header-item'),
      );
      const listeners = (id: number) => commands.filter((c) => c.op === 'event' && c.id === id && c.listener);
      assert.deepEqual(listeners(add.id), [], target);
      const click = listeners(star.id).find((c) => c.type === 'click');
      assert.ok(click, target);
      root.dispatchEvent(click.listener.id, {});
      assert.deepEqual(pressed, ['star'], target);
    } finally {
      root.dispose?.();
    }
  }));

test('A tab of the CSS tab bar gives its id, and says when it was selected already', () =>
  eachCssBar((target, { TabBar }) => {
    const { root, commands } = commandRoot();
    const picked: unknown[] = [];
    try {
      root.render(TabBar, {
        tabs: [{ id: 'home', icon: 'home' }, { id: 'inbox' }, { id: 'locked', disabled: true }],
        selected: 'home',
        onSelect: (id: string, how: object) => picked.push([id, how]),
      });
      const tabs = commands.filter((c) => c.op === 'create' && c.props.className?.split(' ').includes('bake-ui-tab'));
      assert.equal(tabs.length, 3, target);
      const clicks = tabs.map((tab) =>
        commands.find((c) => c.op === 'event' && c.id === tab.id && c.type === 'click' && c.listener),
      );
      assert.equal(clicks[2], undefined, target);
      for (const click of clicks.slice(0, 2)) root.dispatchEvent(click.listener.id, {});
      assert.deepEqual(
        picked,
        [
          ['home', { reselect: true }],
          ['inbox', { reselect: false }],
        ],
        target,
      );
    } finally {
      root.dispose?.();
    }
  }));
