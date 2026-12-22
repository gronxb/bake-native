// pnpm exec vitest run packages/octane/src/lower-views.test.ts
//
// The build-time rewrite of pass-through `View` and `Text` uses to host elements: what it rewrites,
// what stays a component, and that it moves no line.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { compile } from 'octane/compiler';
import { checkSource } from '../compiler/aot-check.ts';
import { intrinsicComponent } from '../compiler/primitive-aliases.ts';
import { lowerViews } from '../compiler/lower-views.ts';

const lower = (code, target = 'ios') => lowerViews(code, '/app/src/App.tsrx', target);
const screen = (body, imports = `import { Text, View } from '@bake-native/octane';`) => `${imports}

export function App(props) @{
${body}
}
`;

test('input is always a TextInput, regardless of its attributes', () => {
  for (const name of ['type', 'onInput', 'checked', 'onChangeCapture']) {
    assert.equal(intrinsicComponent({ name: { name: 'input' }, attributes: [{ name: { name } }] }), 'TextInput');
  }
  for (const target of ['web', 'ios']) {
    assert.match(lower(screen('  <input type="text" />'), target).code, /<BakeTextInput/);
  }
});

test('renderer implementations and browser overrides can still render DOM controls', () => {
  for (const file of [fileURLToPath(new URL('./components.tsrx', import.meta.url)), '/app/src/App.web.tsrx']) {
    assert.equal(lowerViews(screen('<input type="checkbox" />'), file, 'web'), null);
  }
});

test('shared input rejects unsupported types before lowering on native and web', () => {
  for (const target of ['android', 'web']) {
    assert.throws(
      () => lower(screen('  <input type="checkbox" />'), target),
      /type=checkbox unsupported -> <switch value onValueChange>/,
    );
    assert.throws(() => lower(screen('  <input type={"range"} />'), target), /type=range unsupported -> <slider/);
    assert.throws(() => lower(screen('  <input type={props.kind} />'), target), /type=.*unsupported/);
  }
});

test('Text with a level uses the web component and keeps native role inference in core', () => {
  const source = screen('<Text aria-level={props.level}>Shipping</Text>');
  assert.equal(lower(source, 'web'), null);
  assert.match(lower(source).code, /<bake-text aria-level=/);
});

test('a pass-through View and Text become the host elements of the target', () => {
  const source = screen(`  <View class="row" nativeID={props.id} testID="row" accessibilityLabel={props.label}>
    <Text class="name" style={{ color: props.color }}>{props.name}</Text>
    <View class="rule" />
  </View>`);
  const native = lower(source);
  assert.equal(native.count, 3);
  assert.equal(
    native.code,
    screen(`  <bake-container class="row" id={props.id} data-testid="row" aria-label={props.label}>
    <bake-text class="name" style={{ color: props.color }}>{props.name}</bake-text>
    <bake-container class="rule" />
  </bake-container>`),
  );
  for (const target of ['ios', 'mac', 'android', 'windows'])
    assert.equal(lower(source, target).code, native.code, target);
  assert.equal(
    lower(source, 'web').code,
    screen(`  <div class="row" id={props.id} data-testid="row" aria-label={props.label}>
    <span class="name" style={{ color: props.color }}>{props.name}</span>
    <div class="rule" />
  </div>`),
  );
});

test('the rewrite keeps every line where it was', () => {
  const source = screen(`  <View
    class="row"
    nativeID={props.id}
    testID="row"
  >
    @for (const item of props.items; key item.id) {
      <Text
        class="name"
        accessibilityLabel={item.label}
      >{item.name}</Text>
    }
  </View>`);
  const lowered = lower(source).code.split('\n');
  const lines = source.split('\n');
  assert.equal(lowered.length, lines.length);
  for (const [i, line] of lines.entries()) {
    const changed = /View|Text|nativeID|testID|accessibilityLabel/.test(line) && !line.startsWith('import');
    assert.equal(lowered[i] === line, !changed, `line ${i + 1}: ${lowered[i]}`);
  }
});

test('a use the component does more for stays a component', () => {
  for (const [name, use] of [
    ['a spread', `<View class="row" {...props.rest} />`],
    ['a ref', `<View class="row" ref={props.tile} />`],
    ['a key', `<View key={props.id} class="row" />`],
    ['children as an attribute', `<Text children={props.name} />`],
    ['an attribute the component does not take', `<Text class="name" onHoverIn={props.press}>{props.name}</Text>`],
    ['a namespaced attribute', `<View xml:lang="en" />`],
  ]) {
    assert.equal(lower(screen(`  ${use}`)), null, name);
  }
  // One use that stays does not keep the others.
  const mixed = lower(
    screen(`  <View class="field">
    <View class="ball" ref={props.ball} />
    <Text class="rate">{props.rate}</Text>
  </View>`),
  );
  assert.equal(mixed.count, 2);
  assert.match(
    mixed.code,
    /<bake-container class="field">\n    <View class="ball" ref=\{props\.ball\} \/>\n    <bake-text class="rate">\{props\.rate\}<\/bake-text>\n  <\/bake-container>/,
  );
});

test('only the named imports of the package are rewritten, by their local names', () => {
  const renamed = lower(
    screen(
      `  <Box class="row"><Label>{props.name}</Label></Box>`,
      `import { Text as Label, View as Box } from '@bake-native/octane';`,
    ),
  );
  assert.match(renamed.code, /<bake-container class="row"><bake-text>\{props\.name\}<\/bake-text><\/bake-container>/);

  const body = `  <View class="row"><Text>{props.name}</Text></View>`;
  assert.equal(lower(screen(body, `import { Text, View } from './views.tsrx';`)), null, 'another module');
  assert.equal(
    lower(
      screen(
        `  <Bake.View class="row"><Bake.Text>{props.name}</Bake.Text></Bake.View>`,
        `import * as Bake from '@bake-native/octane';`,
      ),
    ),
    null,
    'a namespace import',
  );
  // Image reads `source`, `resizeMode` and `alt`: it stays a component.
  const image = lower(
    screen(
      `  <View class="row"><Image class="logo" source={props.logo} /></View>`,
      `import { Image, View } from '@bake-native/octane';`,
    ),
  );
  assert.equal(image.count, 1);
  assert.match(
    image.code,
    /<bake-container class="row"><Image class="logo" source=\{props\.logo\} \/><\/bake-container>/,
  );
});

test('a name the file uses outside a tag keeps its component', () => {
  // `View` is a value here; `Text` is only ever a tag.
  const aliased = lower(`import { Text, View } from '@bake-native/octane';

const Box = View;

export function App(props) @{
  <Box class="row"><View class="cell"><Text>{props.name}</Text></View></Box>
}
`);
  assert.equal(aliased.count, 1);
  assert.match(
    aliased.code,
    /<Box class="row"><View class="cell"><bake-text>\{props\.name\}<\/bake-text><\/View><\/Box>/,
  );

  // A local binding of the same name: these tags are not the built-in view.
  assert.equal(
    lower(`import { View } from '@bake-native/octane';

function Row({ View }) @{
  <View class="row" />
}
`),
    null,
  );
  assert.equal(
    lower(`import { View } from '@bake-native/octane';

export { View };

export function App() @{
  <View class="row" />
}
`),
    null,
  );
});

test('AOT reports component fallbacks inside a host row and leaves host and SVG children alone', () => {
  const source = screen(
    `  <section>
    @for (const r of props.rows; key r.id) {
      <view>
        <text>{r.name}</text>
        <text numberOfLines={2}>{r.name}</text>
        <svg><svg-text>title</svg-text></svg>
        <input type="range" />
      </view>
    }
    @for (const r of props.rows; key r.id) {
      <view><image source={r.logo} /></view>
    }
  </section>`,
    '',
  );
  assert.deepEqual(
    checkSource(source).map(({ line, column, rule, message }) => [line, column, rule, message]),
    [
      [8, 9, 'aot-template-program', 'component <text> inside a `@for` row (and 1 more in this row).'],
      [14, 13, 'aot-template-program', 'component <image> inside a `@for` row.'],
    ],
  );
});

for (const [tag, props, value] of [
  ['view', 'ref={props.ref}', '"box"'],
  ['text', 'numberOfLines={2}', '{props.cls}'],
  ['image', 'source={props.src}', '"box"'],
  ['scroll-view', '', '{props.cls}'],
  ['pressable', 'onPress={props.press}', '"box"'],
  ['pressable', 'onPress={props.press}', '{props.cls}'],
]) {
  test(`scoped CSS reaches the class prop on a <${tag}> component fallback`, () => {
    const source = screen(
      `  <>
    <${tag} ${props} class=${value} />
    <style>.box { color: red; }</style>
  </>`,
      '',
    );
    const { code } = compile(lower(source).code, '/app/src/App.tsrx', {
      mode: 'client',
      hmr: false,
      renderer: {
        id: 'native',
        target: 'universal',
        text: 'host',
        module: 'bake:renderer',
        capabilities: ['scoped-styles', 'class-name-alias', 'signal-bindings'],
      },
    });
    const hash = /\.box\.(tsrx-[\da-f]+)/.exec(code)?.[1];
    assert.ok(hash);
    const binding = /\[\s*"set",\s*"class",\s*([^\]]+)\]/.exec(code)?.[1];
    assert.ok(binding?.includes(hash), `expected ${hash} in class prop ${binding}`);
    assert.ok(binding.includes(value === '"box"' ? 'box' : 'props.cls'));
  });
}

test('web aliases only receive the enclosing scope and keep explicit style() calls intact', () => {
  const source = screen(
    `  <view class="outer">
    <text class={style("box")} numberOfLines={2} />
    <image className={props.cls} />
    <style>.box { color: red; }</style>
  </view>`,
    '',
  );
  const lowered = lower(source, 'web').code;
  assert.match(lowered, /<BakeView class="outer">/);
  assert.match(lowered, /<BakeText class=\{style\("box"\)\}/);
  const { code } = compile(lowered, '/app/src/App.tsrx', { mode: 'client', hmr: false });
  const hash = /\.box\.(tsrx-[\da-f]+)/.exec(code)?.[1];
  assert.ok(hash);
  assert.ok(code.includes(hash + ' box'));
  assert.match(code, new RegExp(`className['"]?: "${hash} " \\+ .*props\\.cls`));
});

test('imported BakeNative primitives in a file with a scoped <style> block carry the template scope on web and native', () => {
  const source = `import { Pressable, Text, View } from '@bake-native/octane';

export function App(props) @{
  <>
    <style>
      .page { padding: 16px; }
      .action { background: #eee; }
      .out { color: #333; }
    </style>
    <View accessibilityRole="main" class="page">
      <Pressable class="action" onPress={props.onPress}>Generate</Pressable>
      <Text class={props.cls}>Ready</Text>
    </View>
  </>
}
`;
  for (const target of ['web', 'ios']) {
    const lowered = lower(source, target);
    assert.ok(lowered, `${target}: imported primitives inside <style> must be rewritten with style()`);
    assert.match(lowered.code, /<View accessibilityRole="main" class=\{style\("page"\)\}>/);
    assert.match(lowered.code, /<Pressable class=\{style\("action"\)\} onPress=\{props\.onPress\}>/);
    assert.match(lowered.code, /<Text class=\{style\(bakeNormalizeClass\(\(props\.cls\)\)\)\}>/);
    const compiled = compile(
      lowered.code,
      '/app/src/App.tsrx',
      target === 'web'
        ? { mode: 'client', hmr: false }
        : {
            mode: 'client',
            hmr: false,
            renderer: {
              id: 'native',
              target: 'universal',
              text: 'host',
              module: 'bake:renderer',
              capabilities: ['scoped-styles', 'class-name-alias', 'signal-bindings'],
            },
          },
    );
    const hash = /\.page\.(tsrx-[\da-f]+)/.exec(compiled.code)?.[1];
    assert.ok(hash, `${target}: expected scoped CSS hash`);
    assert.ok(compiled.code.includes(`${hash} page`), `${target}: View receives scope hash ${hash}`);
    assert.ok(compiled.code.includes(`${hash} action`), `${target}: Pressable receives scope hash ${hash}`);
  }
});

test('user-defined imported components in a file with a scoped <style> block are left alone', () => {
  assert.equal(
    lower(`import { Card } from './Card.tsrx';

export function App(props) @{
  <>
    <Card class="row">{props.name}</Card>
    <style>
      .row { padding: 8px; }
    </style>
  </>
}
`),
    null,
  );
});

test('a shared HTML tag is rejected and syntax errors are left to the parser', () => {
  assert.throws(() => lower(`export function App() @{\n  <div class="row" />\n}\n`), /element-div/);
  assert.equal(
    lower(`import { View } from '@bake-native/octane';\n\nexport function App() @{\n  <View class="row"\n}\n`),
    null,
  );
});

test('standard attributes and listeners lower by name, alias conflicts stay on the component', () => {
  const source = screen(
    '<View id="v" role="tab" tabIndex={0} onPointerDown={props.down} data-project-key="k"><Text aria-labelledby="v" onClick={props.click} /></View>',
  );
  assert.equal(
    lower(source).code,
    source
      .replace('<View ', '<bake-container ')
      .replace('<Text ', '<bake-text ')
      .replace('</View>', '</bake-container>'),
  );
  assert.equal(lower(screen('<View id="x" nativeID="y" />')), null);
  assert.equal(lower(screen('<Text data-testid="x" testID="y" />')), null);
});

test('platform-guarded wheel bindings are absent from iOS host plans', () => {
  const host = (source: string, target: string) =>
    lowerViews(source, fileURLToPath(new URL('./components.tsrx', import.meta.url)), target);
  const source = screen(
    `<bake-container onWheel={import.meta.env.BAKE_TARGET === 'ios' ? void 0 : props.wheel} onClick={props.click} />`,
  );
  assert.equal(host(source, 'ios').code, screen('<bake-container  onClick={props.click} />'));
  assert.equal(host(source, 'windows'), null);
  assert.equal(host(screen('<bake-container onWheel={props.wheel} />'), 'ios'), null);
  assert.equal(
    lower(screen('<View accessibilityRole="progressbar" aria-valuenow={props.value} />')).code,
    screen('<bake-container role="progressbar" aria-valuenow={props.value} />'),
  );
  assert.equal(lower(screen('<Text accessibilityRole="header" />')), null);
});

test('an inline accessibility value lowers once per field and keeps conflicting attributes on the component', () => {
  const source = screen(
    '<View accessibilityRole="meter" accessibilityValue={{ min: 0, max: 1, now: props.value, text: props.label }} />',
  );
  assert.equal(
    lower(source).code,
    screen(
      '<bake-container role="meter" aria-valuemin={0} aria-valuemax={1} aria-valuenow={props.value} aria-valuetext={props.label} />',
    ),
  );
  assert.equal(lower(screen('<View accessibilityValue={props.value} />')), null);
  assert.equal(lower(screen('<View aria-valuenow={0} accessibilityValue={{now: 2}} />')), null);
});
