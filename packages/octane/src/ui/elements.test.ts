import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { build as viteBuild } from 'vite';
import { compile } from 'octane/compiler';
import { lowerViews } from '../../compiler/lower-views.ts';
import { stepThroughFields } from '../../../core/test/text-field-focus.ts';
import { createTestRoot } from '../../test/host-commands.js';

const uiDir = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(new URL('./elements.tsrx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../../../core/src/ui/ui.css', import.meta.url), 'utf8');
const nativeCss = css.slice(0, css.indexOf('@supports not (-bake-native: true)'));

async function loadUi(target: 'web' | 'windows' | 'mac' | 'android', file: string) {
  const output = await viteBuild({
    logLevel: 'silent',
    define: { 'import.meta.env.BAKE_TARGET': JSON.stringify(target) },
    plugins: [
      {
        name: 'compile-tsrx-ui-test',
        transform(code, id) {
          if (!id.endsWith('.tsrx')) return null;
          const compiled = compile(lowerViews(code, id, target)?.code ?? code, id, {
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
          return { code: compiled.code, map: null };
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      lib: { entry: join(uiDir, file), formats: ['es'] },
      rollupOptions: {
        external: [
          'octane',
          'bake:renderer',
          '@bake-native/core',
          '@bake-native/core/host',
          '@bake-native/core/ui.css',
        ],
      },
    },
  });
  const chunks = Array.isArray(output) ? output : [output];
  const [chunk] = chunks.flatMap((o) => ('output' in o ? o.output : [])).filter((item) => item.type === 'chunk');
  const code = chunk.code.replace(/import ["'][^"']+\.css["'];?/g, '');
  const linked = code.replace(/(from|import) ["']([^"']+)["']/g, (_, keyword, specifier) => {
    const id =
      specifier === 'bake:renderer' || (target !== 'web' && specifier === 'octane')
        ? 'octane/universal/native'
        : specifier;
    return keyword + ' ' + JSON.stringify(import.meta.resolve(id));
  });
  return import('data:text/javascript,' + encodeURIComponent(linked));
}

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

test('Octane Slider forwards style and class/className across Web, Windows, macOS, and Android without clobbering defaults', async () => {
  // Web (CssSlider + appearance="native" <input type="range">)
  const { Slider: WebSlider } = await loadUi('web', 'slider.tsrx');
  for (const [props, expectedTag, expectedClass, expectedStyle] of [
    [{ value: 0.5 }, 'div', 'bake-ui-slider', undefined],
    [
      { value: 0.5, disabled: true, class: 'custom', className: 'extra', style: { width: '100%' } },
      'div',
      'bake-ui-slider bake-ui-disabled custom extra',
      { width: '100%' },
    ],
    [{ appearance: 'native', value: 0.5 }, 'input', undefined, undefined],
    [
      { appearance: 'native', value: 0.5, class: 'custom', style: { width: '100%' } },
      'input',
      'custom',
      { width: '100%' },
    ],
  ] as const) {
    const { root, commands } = createTestRoot();
    try {
      root.render(WebSlider, props);
      const creates = commands.filter((c) => c.op === 'create');
      const host = creates[0];
      assert.equal(host.type, expectedTag);
      assert.equal(host.props.class, expectedClass);
      assert.deepEqual(host.props.style, expectedStyle);
      if (expectedTag === 'div') {
        assert.deepEqual(creates.find((c) => c.props.class === 'bake-ui-slider-fill')?.props.style, { width: '50%' });
        assert.deepEqual(creates.find((c) => c.props.class === 'bake-ui-slider-thumb')?.props.style, { left: '50%' });
      }
    } finally {
      root.unmount();
    }
  }

  // Windows & macOS (CssSlider on native bake-container)
  for (const target of ['windows', 'mac'] as const) {
    const { Slider: DesktopSlider } = await loadUi(target, 'slider.tsrx');
    const { root, commands } = createTestRoot();
    try {
      root.render(DesktopSlider, { value: 0.25, class: 'custom', style: { width: '100%' } });
      const creates = commands.filter((c) => c.op === 'create');
      assert.equal(creates[0].type, 'bake-container');
      assert.equal(creates[0].props.class, 'bake-ui-slider custom');
      assert.deepEqual(creates[0].props.style, { width: '100%' });
      assert.deepEqual(creates.find((c) => c.props.class === 'bake-ui-slider-fill')?.props.style, { width: '25%' });
    } finally {
      root.unmount();
    }
  }

  // Android (RangeSlider on native bake-slider)
  const { Slider: AndroidSlider } = await loadUi('android', 'slider.tsrx');
  {
    const { root, commands } = createTestRoot();
    try {
      root.render(AndroidSlider, { value: 0.5, class: 'custom', className: 'extra', style: { width: '100%' } });
      const host = commands.find((c) => c.op === 'create');
      assert.equal(host.type, 'bake-slider');
      assert.equal(host.props.class, 'bake-ui-range custom extra');
      assert.deepEqual(host.props.style, { width: '100%' });
    } finally {
      root.unmount();
    }
  }

  const controlsCss = readFileSync(new URL('../../../core/src/controls.css', import.meta.url), 'utf8');
  const sharedControls = controlsCss.slice(0, controlsCss.indexOf('@supports not (-bake-native: true)'));
  assert.match(sharedControls, /:where\(\.bake-ui-slider\)\s*\{[^}]*width:\s*160px;[^}]*height:\s*28px;/);
  assert.match(
    sharedControls,
    /:where\(\.bake-ui-range\)\s*\{[^}]*flex:\s*none;[^}]*width:\s*160px;[^}]*height:\s*28px;[^}]*margin:\s*0;/,
  );
});

test('Octane Slider passes aria-hidden on to its host element on every target, also through a spread', async () => {
  for (const [target, more, tag] of [
    ['web', {}, 'div'],
    ['web', { appearance: 'native' }, 'input'],
    ['windows', {}, 'bake-container'],
    ['mac', {}, 'bake-container'],
    ['android', {}, 'bake-slider'],
  ] as const) {
    const { Slider } = await loadUi(target, 'slider.tsrx');
    for (const [value, written] of [
      [true, 'true'],
      ['true', 'true'],
      [false, 'false'],
      ['false', 'false'],
      [undefined, undefined],
    ] as const) {
      const { root, commands } = createTestRoot();
      try {
        root.render(Slider, { value: 0.5, accessibilityLabel: 'Volume', ...more, 'aria-hidden': value });
        const host = commands.find((c) => c.op === 'create');
        assert.equal(host.type, tag);
        assert.equal(host.props['aria-hidden'], written, `${target} ${tag} ${value}`);
        assert.equal(host.props['aria-label'], 'Volume');
      } finally {
        root.unmount();
      }
    }
  }
});

test('Octane CssSlider remaps 25% and 75% track taps accurately after dynamic width changes via getBoundingClientRect at press', async () => {
  for (const target of ['windows', 'mac', 'web'] as const) {
    const { Slider: TargetSlider } = await loadUi(target, 'slider.tsrx');
    const { root, commands } = createTestRoot();
    const values: number[] = [];
    const renderAt = (value: number) =>
      root.render(TargetSlider, {
        value,
        min: 0,
        max: 100,
        step: 5,
        style: { width: '100%' },
        onValueChange: (next: number) => values.push(next),
      });
    const listenerId = (type: string) => {
      const ev = [...commands].reverse().find((c) => c.op === 'event' && c.type === type);
      assert.ok(ev, `${target} registers ${type}`);
      return ev.listener.id;
    };
    let currentRect = { left: 16, top: 40, width: 288, height: 28 };
    try {
      renderAt(50);
      assert.equal(
        commands.some((c) => c.op === 'event' && c.type === 'onLayout'),
        false,
        `${target} CssSlider must not mix onLayout with pointer coordinates`,
      );

      const pointerDown = (clientX: number, scrollX = 0) => {
        root.dispatchEvent(listenerId('onPointerDown'), {
          pointerId: 1,
          pageX: clientX + scrollX,
          clientX,
          currentTarget: { getBoundingClientRect: () => currentRect },
        });
      };

      // 1) Initial wide box (window x=16, width=288)
      pointerDown(16 + 288 * 0.25);
      assert.equal(values.at(-1), 25);
      renderAt(25);
      pointerDown(16 + 288 * 0.75);
      assert.equal(values.at(-1), 75);
      renderAt(75);

      // 2) Container narrows (window x=16, width=168)
      currentRect = { left: 16, top: 40, width: 168, height: 28 };
      pointerDown(16 + 168 * 0.25);
      assert.equal(values.at(-1), 25);
      renderAt(25);
      pointerDown(16 + 168 * 0.75);
      assert.equal(values.at(-1), 75);
      renderAt(75);

      // 3) Offset root below an opaque header (window origin (24, 186)) + horizontal scroll (50):
      //    track at window x = 24 + 10 = 34, width = 240; clientX matches getBoundingClientRect().left directly.
      currentRect = { left: 34, top: 226, width: 240, height: 28 };
      pointerDown(34 + 240 * 0.25, 50);
      assert.equal(values.at(-1), 25);
    } finally {
      root.unmount();
    }
  }
});

test('Octane Universal UI is SwiftUI inside a Host on iOS only', () => {
  const indexSrc = readFileSync(new URL('./index.tsrx', import.meta.url), 'utf8');
  const sliderSrc = readFileSync(new URL('./slider.tsrx', import.meta.url), 'utf8');
  const swiftHostSrc = readFileSync(new URL('./swift-host.tsrx', import.meta.url), 'utf8');
  const swiftUiSrc = readFileSync(new URL('../swift-ui/index.tsrx', import.meta.url), 'utf8');
  assert.match(sliderSrc, /BAKE_TARGET === 'windows' \|\| import\.meta\.env\.BAKE_TARGET === 'mac'/);
  assert.match(sliderSrc, /export const Slider = WEB \|\| DESKTOP \? TrackSlider : RangeSlider;/);
  // `false` would turn SwiftUI's measuring off, so it is not passed on.
  assert.match(swiftHostSrc, /<swiftui-host\b[^>]*matchContents=\{p\.props\.matchContents \|\| undefined\}/);
  assert.match(indexSrc, /const SWIFT_UI = import\.meta\.env\.BAKE_TARGET === 'ios';/);
  assert.doesNotMatch(swiftHostSrc, /BAKE_TARGET === |\bMAC\b/);
  assert.doesNotMatch(swiftUiSrc, /BAKE_TARGET === 'mac'|\bMAC\b/);
});

test('Octane controls of the shared elements keep their name, state and press action on macOS', async () => {
  const { Switch, Checkbox, Button } = await loadUi('mac', 'elements.tsrx');
  for (const [Control, role, props, name] of [
    [Switch, 'switch', { label: 'Wi-Fi', value: true }, 'Wi-Fi'],
    [Checkbox, 'checkbox', { label: 'Terms', value: true }, 'Terms'],
    [Button, 'button', { label: 'Save' }, undefined],
  ] as const) {
    const calls: unknown[] = [];
    const { root, commands } = createTestRoot();
    try {
      root.render(Control, {
        ...props,
        onValueChange: (value: boolean) => calls.push(value),
        onPress: () => calls.push('press'),
      });
      const control = commands.find((c) => c.op === 'create' && c.props.role === role);
      assert.ok(control, `${role} is on screen`);
      assert.equal(control.type, 'bake-container');
      assert.equal(control.props['aria-label'], name);
      assert.equal(control.props['aria-disabled'], 'false');
      // The desktop host focuses a box with a press handler and presses it on Space and Enter.
      const click = commands.find((c) => c.op === 'event' && c.type === 'onClick');
      root.dispatchEvent(click.listener.id, {});
      assert.deepEqual(calls, [role === 'button' ? 'press' : false]);
    } finally {
      root.unmount();
    }
  }
});

test('A shared Octane Text of two lines ends a word that is too wide in an ellipsis, and a hidden one stays hidden', async () => {
  const { Text } = await loadUi('mac', 'elements.tsrx');
  const styles = [false, true].map((hidden) => {
    const { root, commands } = createTestRoot();
    try {
      root.render(Text, { numberOfLines: 2, hidden, children: 'extraordinary' });
      const { style } = commands.find((c) => c.op === 'create' && c.type === 'bake-text').props;
      return [style?.WebkitLineClamp, style?.overflow, style?.textOverflow, style?.display];
    } finally {
      root.unmount();
    }
  });
  // An inline `display` would show the hidden text.
  const none = undefined;
  assert.deepEqual(styles, [
    [2, 'hidden', 'ellipsis', '-webkit-box'],
    [none, none, none, none],
  ]);
});

test('A multiline Octane TextInput gives its rows by the name of HTML on every target', async () => {
  for (const target of ['web', 'windows', 'mac', 'android'] as const) {
    const { TextInput } = await loadUi(target, 'elements.tsrx');
    for (const rows of [3, undefined]) {
      const { root, commands } = createTestRoot();
      try {
        root.render(TextInput, { multiline: true, rows });
        const field = commands.find((c) => c.op === 'create');
        assert.equal(field.type, target === 'web' ? 'textarea' : 'bake-textinput');
        // The core sizes a text area by `rows`, as a browser does; no target reads another name.
        assert.equal(field.props.rows, rows, target);
        assert.ok(!('numberOfLines' in field.props), target);
      } finally {
        root.unmount();
      }
    }
  }
});

test('KeyboardController reaches the text fields inside an Octane Host on macOS', async () => {
  const { Fields } = await loadUi('mac', '../../test/host-fields.tsrx');
  const { root, commands } = createTestRoot();
  try {
    root.render(Fields, {});
    stepThroughFields(commands, 'macos', ['Name', 'City']);
  } finally {
    root.unmount();
  }
});

test('Octane Header and TabBar route web, macOS, and Windows to shared CSS modules while iOS and Android keep native bars', () => {
  const headerSrc = readFileSync(new URL('./header.tsrx', import.meta.url), 'utf8');
  const cssHeaderSrc = readFileSync(new URL('./css-header.tsrx', import.meta.url), 'utf8');
  const tabBarSrc = readFileSync(new URL('./tab-bar.tsrx', import.meta.url), 'utf8');
  const cssTabBarSrc = readFileSync(new URL('./css-tab-bar.tsrx', import.meta.url), 'utf8');
  for (const src of [headerSrc, tabBarSrc]) {
    assert.match(src, /BAKE_TARGET === 'web'/);
    assert.match(src, /BAKE_TARGET === 'mac'/);
    assert.match(src, /BAKE_TARGET === 'windows'/);
  }
  assert.match(cssHeaderSrc, /import '@bake-native\/core\/ui\.css';/);
  assert.match(cssHeaderSrc, /'bake-ui-header'/);
  assert.match(cssHeaderSrc, /height: `\$\{props\.largeTitle \? headerHeights\.large : headerHeights\.standard\}px`/);
  assert.match(cssHeaderSrc, /@if \(!props\.largeTitle && props\.subtitle\)/);
  assert.match(cssHeaderSrc, /activateOnKey/);
  assert.match(cssTabBarSrc, /tabindex=\{t\.disabled \? -1 : 0\}/);
  assert.match(cssTabBarSrc, /onKeyDown=/);
  // The icon is core's choice (core's tab-icon-path.test.ts), as in React.
  assert.match(cssTabBarSrc, /d=\{tabIconPath\(t, t\.id === props\.selected\)\}/);
});

test('A badge of the Octane CSS bars is the description of its button or tab, exactly when it is drawn', async () => {
  for (const target of ['web', 'windows', 'mac'] as const) {
    const [{ CssHeader }, { CssTabBar }] = await Promise.all([
      loadUi(target, 'css-header.tsrx'),
      loadUi(target, 'css-tab-bar.tsrx'),
    ]);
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
      for (const [Bar, props, owner, badgeClass, count] of [
        [
          CssHeader,
          { title: 'Contacts', leftItems: items, rightItems: items },
          'bake-ui-header-item',
          'bake-ui-header-badge',
          4,
        ],
        [CssTabBar, { tabs, selected: 'inbox' }, 'bake-ui-tab', 'bake-ui-badge', 1],
      ] as const) {
        const { root, commands } = createTestRoot();
        try {
          root.render(Bar, props);
          const created = commands.filter((c) => c.op === 'create').map((c) => c.props);
          const has = (name: string) =>
            created.filter((p) =>
              String(p.class ?? '')
                .split(' ')
                .includes(name),
            );
          const at = `${target} ${owner} ${JSON.stringify(badge)}`;
          assert.deepEqual(
            has(owner).map((p) => p['aria-description']),
            Array(count).fill(text),
            at,
          );
          assert.deepEqual(
            has(badgeClass).map((p) => p['aria-hidden']),
            Array(text === undefined ? 0 : count).fill('true'),
            at,
          );
        } finally {
          root.unmount();
        }
      }
    }
  }
});

test('A tab of the Octane CSS tab bar shows the text of its badge, and a tab without one draws nothing for it', async () => {
  const tabs = [
    { id: 'inbox', title: 'Inbox', badge: 3 },
    { id: 'home', title: 'Home' },
  ];
  for (const target of ['web', 'windows', 'mac'] as const) {
    const { CssTabBar } = await loadUi(target, 'css-tab-bar.tsrx');
    const { root, commands } = createTestRoot();
    try {
      root.render(CssTabBar, { tabs, selected: 'home' });
      const textsIn = (parent: number | null): string[] =>
        commands
          .filter((c) => c.op === 'insert' && c.parent === parent)
          .flatMap(({ id }) => {
            const { type, props } = commands.find((c) => c.op === 'create' && c.id === id);
            return type === '#text' ? [props.value] : textsIn(id);
          });
      assert.deepEqual(textsIn(null), ['Inbox', '3', 'Home'], target);
    } finally {
      root.unmount();
    }
  }
});

/** Renders one of the CSS bars on each target that draws it, and gives `check` what it created. */
async function eachCssBar(
  file: 'css-header.tsrx' | 'css-tab-bar.tsrx',
  props: object,
  check: (target: string, bar: { named(name: string): any[]; commands: any[]; root: any }) => void,
) {
  for (const target of ['web', 'windows', 'mac'] as const) {
    const ui = await loadUi(target, file);
    const { root, commands } = createTestRoot();
    const named = (name: string) =>
      commands.filter(
        (c) =>
          c.op === 'create' &&
          String(c.props.class ?? '')
            .split(' ')
            .includes(name),
      );
    try {
      root.render(ui.CssHeader ?? ui.CssTabBar, props);
      check(target, { named, commands, root });
    } finally {
      root.unmount();
    }
  }
}

test('The title of the Octane CSS header is a heading only when there is one, and keeps its place without', async () => {
  for (const [title, role, level] of [
    ['Contacts', 'heading', '1'],
    [undefined, undefined, undefined],
    [null, undefined, undefined],
    ['', undefined, undefined],
    ['  ', undefined, undefined],
  ] as const) {
    const props = { title, rightItems: [{ id: 'done', title: 'Done' }] };
    await eachCssBar('css-header.tsrx', props, (target, { named }) => {
      const titles = named('bake-ui-header-title');
      const at = `${target} ${JSON.stringify(title)}`;
      assert.equal(titles.length, 1, at);
      assert.equal(titles[0].props.role, role, at);
      assert.equal(titles[0].props['aria-level'], level, at);
    });
  }
});

test('The title of the Octane CSS header becomes a heading when its text arrives, and stops when it goes', async () => {
  for (const target of ['web', 'windows', 'mac'] as const) {
    const { CssHeader } = await loadUi(target, 'css-header.tsrx');
    const { root, commands } = createTestRoot();
    try {
      root.render(CssHeader, {});
      const { id } = commands.find(
        (c) => c.op === 'create' && String(c.props.class).split(' ').includes('bake-ui-header-title'),
      );
      const roleAfter = (title?: string) => {
        commands.length = 0;
        root.render(CssHeader, { title });
        return commands
          .filter((c) => c.op === 'update' && c.id === id)
          .map((c) => [c.props.role, c.props['aria-level']]);
      };
      assert.deepEqual(roleAfter('Contacts'), [['heading', '1']], target);
      assert.deepEqual(roleAfter(), [[undefined, undefined]], target);
    } finally {
      root.unmount();
    }
  }
});

test('An empty color of the Octane CSS tab bar is the default color, as a missing one', async () => {
  const tabs = [
    { id: 'home', icon: 'home' },
    { id: 'inbox', icon: 'inbox' },
  ];
  for (const [colors, want] of [
    [{}, ['#007aff', '#8e8e93']],
    [{ tintColor: '', inactiveTintColor: '' }, ['#007aff', '#8e8e93']],
    [{ tintColor: '#0f766e', inactiveTintColor: '#334155' }, ['#0f766e', '#334155']],
  ] as const) {
    await eachCssBar('css-tab-bar.tsrx', { tabs, selected: 'home', ...colors }, (target, { named, commands }) => {
      const at = `${target} ${JSON.stringify(colors)}`;
      assert.deepEqual(
        named('bake-ui-tab').map((c) => c.props.style.color),
        want,
        at,
      );
      const paths = commands.filter((c) => c.op === 'create' && c.type === 'path');
      assert.deepEqual(
        paths.map((c) => c.props.fill),
        want,
        at,
      );
    });
  }
});

test('A tab of the Octane CSS tab bar without a title is named by its id', () =>
  eachCssBar('css-tab-bar.tsrx', { tabs: [{ id: 'profile', icon: 'person' }] }, (target, { named, commands }) => {
    assert.deepEqual(
      named('bake-ui-tab').map((c) => c.props['aria-label']),
      ['profile'],
      target,
    );
    const texts = commands.filter((c) => c.op === 'create' && c.type === '#text');
    assert.deepEqual(
      texts.map((c) => c.props.value),
      ['profile'],
      target,
    );
  }));

test('A disabled button of the Octane CSS header takes no press, and an enabled one gives its id', async () => {
  const pressed: string[] = [];
  const props = {
    title: 'Contacts',
    leftItems: [{ id: 'add', title: 'Add', disabled: true }],
    rightItems: [{ id: 'star', title: 'Star' }],
    onItemPress: (id: string) => pressed.push(id),
  };
  await eachCssBar('css-header.tsrx', props, (target, { named, commands, root }) => {
    const [add, star] = named('bake-ui-header-item');
    const listeners = (id: number) => commands.filter((c) => c.op === 'event' && c.id === id && c.listener);
    // A browser sends no click to a disabled <button>. The other targets have no such element.
    if (target === 'web') assert.deepEqual([add.type, add.props.disabled], ['button', true]);
    else assert.deepEqual(listeners(add.id), [], target);
    const click = listeners(star.id).find((c) => c.type === 'onClick');
    assert.ok(click, target);
    pressed.length = 0;
    root.dispatchEvent(click.listener.id, {});
    assert.deepEqual(pressed, ['star'], target);
  });
});

test('A tab of the Octane CSS tab bar gives its id, and says when it was selected already', async () => {
  const picked: unknown[] = [];
  const props = {
    tabs: [{ id: 'home', icon: 'home' }, { id: 'inbox' }, { id: 'locked', disabled: true }],
    selected: 'home',
    onSelect: (id: string, how: object) => picked.push([id, how]),
  };
  await eachCssBar('css-tab-bar.tsrx', props, (target, { named, commands, root }) => {
    picked.length = 0;
    for (const tab of named('bake-ui-tab')) {
      const click = commands.find((c) => c.op === 'event' && c.id === tab.id && c.type === 'onClick' && c.listener);
      assert.ok(click, target);
      root.dispatchEvent(click.listener.id, {});
    }
    assert.deepEqual(
      picked,
      [
        ['home', { reselect: true }],
        ['inbox', { reselect: false }],
      ],
      target,
    );
  });
});
