// pnpm exec vitest run packages/octane/src/lower-views.test.ts
//
// The build-time rewrite of pass-through `View` and `Text` uses to host elements: what it rewrites,
// what stays a component, and that it moves no line.
import assert from 'node:assert/strict';
import {
  guardCases,
  refCases,
  refReplacements,
  scrollReads,
  scrollWrites,
  primitiveSource,
  valid,
} from '../../../tests/fail-closed/element-ref-cases.ts';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'vitest';
import { compile } from 'octane/compiler';
import { parseSync, UI_COMPONENTS } from 'bake-native/compiler';
import { RN_TIER1_EXPORTS } from '../../compiler/src/fail-closed/rn-compat.ts';
import { checkSource } from '../compiler/aot-check.ts';
import { intrinsicComponent } from '../compiler/primitive-aliases.ts';
import { lowerViews, SCOPED_COMPONENTS } from '../compiler/lower-views.ts';
import { compileNative } from '../test/native-templates.ts';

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

test('a style with two names for one side keeps the component, which writes it in source order', () => {
  for (const target of ['ios', 'web']) {
    for (const style of [
      'borderTopWidth: 1, borderWidth: props.w',
      "padding: '8px', 'padding-top': '4px'",
      'inset: 0, top: 4',
    ])
      assert.equal(lower(screen(`  <View style={{ ${style} }} />`), target), null, `${target}: ${style}`);
    assert.equal(lower(screen('  <View style={{ borderTopWidth: 1, borderColor: props.c }} />'), target).count, 1);
  }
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
        <svg><title>title</title></svg>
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

const compileScoped = (source: string, target: 'web' | 'ios', mustLower = true) => {
  const lowered = lower(source, target);
  if (mustLower) assert.ok(lowered, `${target}: expected scoped lowering`);
  const input = lowered ? lowered.code : source;
  const compiled = compile(
    input,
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
  assert.doesNotMatch(compiled.code, /\bstyle\s*\(/, `${target}: compiled JS must not emit runtime style() calls`);
  return { lowered, code: compiled.code };
};

const evaluateScopedComponent = (
  compiledCode: string,
  exportName: string,
  target: 'web' | 'ios',
  globals: Record<string, unknown>,
  props?: any,
) => {
  const calls: { component: unknown; props: Record<string, unknown> }[] = [];
  const normalizeClass = (v: unknown) =>
    Array.isArray(v) ? v.filter(Boolean).join(' ') : typeof v === 'string' ? v : '';
  const body = compiledCode
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(new RegExp(`export\\s+const\\s+${exportName}\\s*=`), `const ${exportName} =`);
  const runtime: Record<string, unknown> =
    target === 'web'
      ? {
          _$injectStyle: () => {},
          _$markWarm: (fn: any) => fn,
          _$registerWarmPlan: () => {},
          _$warmChild: () => {},
          _$componentSlot: (_s: any, _i: any, _p: any, component: unknown, componentProps: Record<string, unknown>) => {
            calls.push({ component, props: componentProps });
          },
          bakeNormalizeClass: normalizeClass,
          ...globals,
        }
      : {
          __octaneRegisterStyles: () => {},
          __octaneDefineUniversalComponent: (_t: any, fn: any) => fn,
          __octaneUniversalPlan: (_t: any, plan: any) => plan,
          __octaneUniversalValue: (_plan: any, values: any) => values,
          __octaneUniversalComponent: (_t: any, component: unknown, componentProps: Record<string, unknown>) => {
            calls.push({ component, props: componentProps });
            return { component, props: componentProps };
          },
          __octaneUniversalProps: (entries: [string, string, unknown][]) =>
            Object.fromEntries(entries.map(([, k, v]) => [k, v])),
          _$markWarm: (fn: any) => fn,
          _$useBatch: () => {},
          _$warmChild: () => {},
          bakeNormalizeClass: normalizeClass,
          ...globals,
        };
  const fn = new Function(...Object.keys(runtime), `${body}\nreturn ${exportName};`)(...Object.values(runtime));
  if (target === 'web') fn(props ?? {}, { block: { parentNode: null, endMarker: null } });
  else fn(props ?? {});
  return calls;
};

test('local style bindings (const style and { style } parameter) do not collide with lowered style() scoping', () => {
  const View = Symbol('View');
  const compileTarget = (source: string, target: 'web' | 'ios') => compileScoped(source, target).code;
  const evaluateComponent = (compiledCode: string, exportName: string, target: 'web' | 'ios', props?: any) => ({
    calls: evaluateScopedComponent(compiledCode, exportName, target, { View }, props),
    View,
  });

  // Case A: local `const style = { padding: 8 }` alongside static and dynamic class
  const constStyleSource = `import { View } from '@bake-native/octane';

export function App(props: { cls?: string }) @{
  const style = { padding: 8 };
  <>
    <style>.page { color: red; }</style>
    <View class="page" style={style} />
    <View class={props.cls} style={style} />
  </>
}
`;
  // Case B: destructured `{ style }` parameter alongside static and dynamic class
  const paramStyleSource = `import { View } from '@bake-native/octane';

export function Row({ style, cls }: { style?: any; cls?: string }) @{
  <>
    <style>.page { color: red; }</style>
    <View class="page" style={style} />
    <View class={cls} style={style} />
  </>
}
`;

  for (const target of ['web', 'ios'] as const) {
    const compiledConst = compileTarget(constStyleSource, target);
    const constHash = /\.page\.(tsrx-[\da-f]+)/.exec(compiledConst)?.[1];
    assert.ok(constHash, `${target}: missing scope hash for const style case`);
    const constResult = evaluateComponent(compiledConst, 'App', target, { cls: 'active' });
    assert.equal(constResult.calls.length, 2);
    assert.equal(constResult.calls[0].component, constResult.View);
    assert.equal(constResult.calls[0].props.class, `${constHash} page`);
    assert.deepEqual(constResult.calls[0].props.style, { padding: 8 });
    assert.equal(constResult.calls[1].props.class, `${constHash} active`);
    assert.deepEqual(constResult.calls[1].props.style, { padding: 8 });

    const compiledParam = compileTarget(paramStyleSource, target);
    const paramHash = /\.page\.(tsrx-[\da-f]+)/.exec(compiledParam)?.[1];
    assert.ok(paramHash, `${target}: missing scope hash for param style case`);
    const passedStyle = { padding: 8, marginTop: 4 };
    const paramResult = evaluateComponent(compiledParam, 'Row', target, { style: passedStyle, cls: 'selected' });
    assert.equal(paramResult.calls.length, 2);
    assert.equal(paramResult.calls[0].component, paramResult.View);
    assert.equal(paramResult.calls[0].props.class, `${paramHash} page`);
    assert.equal(paramResult.calls[0].props.style, passedStyle);
    assert.equal(paramResult.calls[1].props.class, `${paramHash} selected`);
    assert.equal(paramResult.calls[1].props.style, passedStyle);
  }
});

test('secondary *Class / *ClassName props receive scoped styles with and without class on web and native', () => {
  const KeyboardAwareScrollView = Symbol('KeyboardAwareScrollView');
  const ScrollView = Symbol('ScrollView');

  // Case A: without `class="wrap"`
  const withoutPrimary = `import { KeyboardAwareScrollView, ScrollView } from '@bake-native/octane';

export function App(props: { dyn?: string }) @{
  <>
    <style>.form { gap: 12px; }</style>
    <KeyboardAwareScrollView contentContainerClass="form" />
    <ScrollView contentContainerClassName="form" />
    <KeyboardAwareScrollView contentContainerClass={props.dyn} />
  </>
}
`;

  // Case B: with `class="wrap"`
  const withPrimary = `import { KeyboardAwareScrollView, ScrollView } from '@bake-native/octane';

export function App(props: { dyn?: string }) @{
  <>
    <style>
      .wrap { flex: 1; }
      .form { gap: 12px; }
    </style>
    <KeyboardAwareScrollView class="wrap" contentContainerClass="form" />
    <ScrollView class="wrap" contentContainerClassName="form" />
    <ScrollView class="wrap" contentContainerClassName={props.dyn} />
  </>
}
`;

  for (const target of ['web', 'ios'] as const) {
    const resA = compileScoped(withoutPrimary, target);
    const hashA = /\.form\.(tsrx-[\da-f]+)/.exec(resA.code)?.[1];
    assert.ok(hashA, `${target}: missing scope hash for withoutPrimary`);
    const callsA = evaluateScopedComponent(
      resA.code,
      'App',
      target,
      { KeyboardAwareScrollView, ScrollView },
      { dyn: 'active-form' },
    );
    assert.equal(callsA.length, 3);
    assert.equal(callsA[0].component, KeyboardAwareScrollView);
    assert.equal(callsA[0].props.class, hashA);
    assert.equal(callsA[0].props.contentContainerClass, `${hashA} form`);
    assert.equal(callsA[1].component, ScrollView);
    assert.equal(callsA[1].props.class, hashA);
    assert.equal(callsA[1].props.contentContainerClassName, `${hashA} form`);
    assert.equal(callsA[2].component, KeyboardAwareScrollView);
    assert.equal(callsA[2].props.class, hashA);
    assert.equal(callsA[2].props.contentContainerClass, `${hashA} active-form`);

    const resB = compileScoped(withPrimary, target);
    const hashB = /\.form\.(tsrx-[\da-f]+)/.exec(resB.code)?.[1];
    assert.ok(hashB, `${target}: missing scope hash for withPrimary`);
    const callsB = evaluateScopedComponent(
      resB.code,
      'App',
      target,
      { KeyboardAwareScrollView, ScrollView },
      { dyn: 'active-form' },
    );
    assert.equal(callsB.length, 3);
    assert.equal(callsB[0].component, KeyboardAwareScrollView);
    assert.equal(callsB[0].props.class, `${hashB} wrap`);
    assert.equal(callsB[0].props.contentContainerClass, `${hashB} form`);
    assert.equal(callsB[1].component, ScrollView);
    assert.equal(callsB[1].props.class, `${hashB} wrap`);
    assert.equal(callsB[1].props.contentContainerClassName, `${hashB} form`);
    assert.equal(callsB[2].component, ScrollView);
    assert.equal(callsB[2].props.class, `${hashB} wrap`);
    assert.equal(callsB[2].props.contentContainerClassName, `${hashB} active-form`);
  }

  // Case C: spread alongside secondary *Class prop wraps contentContainerClass without injecting class={style("")}
  const withSpread = `import { KeyboardAwareScrollView } from '@bake-native/octane';

export function App(props: { rest?: any }) @{
  <>
    <style>.form { gap: 12px; }</style>
    <KeyboardAwareScrollView {...props.rest} contentContainerClass="form" />
  </>
}
`;
  for (const target of ['web', 'ios'] as const) {
    const lowered = lower(withSpread, target);
    assert.ok(lowered, `${target}: spread + contentContainerClass must be lowered`);
    assert.match(
      lowered.code,
      /<KeyboardAwareScrollView \{\.\.\.props\.rest\} contentContainerClass=\{style\("form"\)\} \/>/,
    );
    assert.doesNotMatch(lowered.code, /class=\{style\(""\)\}/);
  }
});

test('namespace imports scope known BakeNative primitives and respect lexical shadowing on web and native', () => {
  const Bake = {
    View: Symbol('Bake.View'),
    KeyboardAwareScrollView: Symbol('Bake.KeyboardAwareScrollView'),
    Platform: { OS: 'ios' },
  };
  const UI = { Picker: Symbol('UI.Picker'), Button: Symbol('UI.Button') };
  const Swift = { Host: Symbol('Swift.Host'), BakeView: Symbol('Swift.BakeView'), Link: Symbol('Swift.Link') };
  const RN = { View: Symbol('RN.View') };

  const namespaceSource = `import * as Bake from '@bake-native/octane';
import * as UI from '@bake-native/octane/ui';
import * as Swift from '@bake-native/octane/ui/swift-ui';
import * as RN from 'react-native';

export function App(props: { cls?: string }) @{
  const os = Bake.Platform.OS;
  <>
    <style>
      .x { color: red; }
      .form { gap: 12px; }
    </style>
    <Bake.View class="x" data-os={os} />
    <Bake.KeyboardAwareScrollView contentContainerClass="form" />
    <UI.Picker class={props.cls} />
    <UI.Button />
    <Swift.Host class="x" />
    <Swift.BakeView class="x" />
    <Swift.Link />
    <RN.View class="x" />
  </>
}
`;

  for (const target of ['web', 'ios'] as const) {
    const res = compileScoped(namespaceSource, target);
    const hash = /\.x\.(tsrx-[\da-f]+)/.exec(res.code)?.[1];
    assert.ok(hash, `${target}: missing scope hash for namespace imports`);
    const calls = evaluateScopedComponent(res.code, 'App', target, { Bake, UI, Swift, RN }, { cls: 'picked' });
    assert.equal(calls.length, 8);
    assert.equal(calls[0].component, Bake.View);
    assert.equal(calls[0].props.class, `${hash} x`);
    assert.equal(calls[1].component, Bake.KeyboardAwareScrollView);
    assert.equal(calls[1].props.class, hash);
    assert.equal(calls[1].props.contentContainerClass, `${hash} form`);
    assert.equal(calls[2].component, UI.Picker);
    assert.equal(calls[2].props.class, `${hash} picked`);
    assert.equal(calls[3].component, UI.Button);
    assert.equal(calls[3].props.class, undefined);
    assert.equal(calls[4].component, Swift.Host);
    assert.equal(calls[4].props.class, `${hash} x`);
    assert.equal(calls[5].component, Swift.BakeView);
    assert.equal(calls[5].props.class, `${hash} x`);
    assert.equal(calls[6].component, Swift.Link);
    assert.equal(calls[6].props.class, undefined);
    assert.equal(calls[7].component, RN.View);
    assert.equal(calls[7].props.class, `${hash} x`);
  }

  // Shadowed local `Bake` via const or parameter stays untouched while unshadowed sibling is still scoped
  const shadowedConstSource = `import * as Bake from '@bake-native/octane';

export function App() @{
  const Bake = { View: () => null };
  <>
    <style>.x { color: red; }</style>
    <Bake.View class="x" />
  </>
}
`;
  const shadowedParamSource = `import * as Bake from '@bake-native/octane';

export function App({ Bake }: { Bake: { View: any } }) @{
  <>
    <style>.x { color: red; }</style>
    <Bake.View class="x" />
  </>
}
`;
  const otherNamespaceSource = `import * as Other from './other';

export function App() @{
  <>
    <style>.x { color: red; }</style>
    <Other.View class="x" />
  </>
}
`;
  for (const target of ['web', 'ios'] as const) {
    assert.equal(lower(shadowedConstSource, target), null, `${target}: local const Bake must stay untouched`);
    assert.equal(lower(shadowedParamSource, target), null, `${target}: parameter Bake must stay untouched`);
    assert.equal(lower(otherNamespaceSource, target), null, `${target}: non-Bake namespace must stay untouched`);

    const LocalView = Symbol('LocalView');
    const resShadow = compileScoped(shadowedParamSource, target, false);
    const callsShadow = evaluateScopedComponent(resShadow.code, 'App', target, {}, { Bake: { View: LocalView } });
    assert.equal(callsShadow.length, 1);
    assert.equal(callsShadow[0].component, LocalView);
    assert.equal(callsShadow[0].props.class, 'x');
  }

  // @for shadowing leaves inner <Bake.View> untouched while outer <Bake.View> is still scoped;
  // nested <UI.Picker.Item> stays untouched; <Bake.Svg> scopes class and permits SVG child tags
  const mixedScopeSource = `import * as Bake from '@bake-native/octane';
import * as UI from '@bake-native/octane/ui';

export function App(props: { items: { id: string; View: any }[] }) @{
  <>
    <style>.x { color: red; }</style>
    <Bake.View class="x" />
    @for (const Bake of props.items; key Bake.id) {
      <Bake.View class="x" />
    }
    <UI.Picker.Item class="x" />
    <Bake.Svg class="x"><path d="M0 0h10v10H0z" /></Bake.Svg>
  </>
}
`;
  for (const target of ['web', 'ios'] as const) {
    const lowered = lower(mixedScopeSource, target);
    assert.ok(lowered, `${target}: mixed namespace scope must be lowered`);
    assert.match(lowered.code, /<Bake\.View class=\{style\("x"\)\} \/>\n    @for/);
    assert.match(lowered.code, /@for \(const Bake of props\.items; key Bake\.id\) \{\n      <Bake\.View class="x" \/>/);
    assert.match(lowered.code, /<UI\.Picker\.Item class="x" \/>/);
    assert.match(lowered.code, /<Bake\.Svg class=\{style\("x"\)\}><path d="M0 0h10v10H0z" \/><\/Bake\.Svg>/);
  }
});

const octaneSrcDir = dirname(fileURLToPath(import.meta.url));

const isExhaustiveClassProp = (name: string) =>
  name === 'class' || name === 'className' || name.endsWith('Class') || name.endsWith('ClassName');

function resolveDtsImport(fromFile: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), spec);
  for (const candidate of [base, base.replace(/\.js$/, '.d.ts'), base + '.d.ts']) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Parse a .d.ts entrypoint and its local re-exports using parseSync, returning every exported
 * PascalCase component mapped to all class props it declares or inherits (`class`, `className`,
 * and every prop ending in `Class` or `ClassName`).
 */
function classPropsByExportFromDts(entryDts: string): Map<string, string[]> {
  interface FileEnv {
    types: Map<string, { file: string; node: any }>;
    values: Map<string, { file: string; node: any }>;
  }
  const files = new Map<string, FileEnv>();

  const loadFile = (file: string): FileEnv => {
    const cached = files.get(file);
    if (cached) return cached;
    const env: FileEnv = { types: new Map(), values: new Map() };
    files.set(file, env);
    const parsed = parseSync(file, readFileSync(file, 'utf8'));
    assert.equal(parsed.errors.length, 0, `${file} failed to parse`);

    const localValues = new Map<string, any>();
    for (const stmt of parsed.program.body) {
      const decl = stmt.type === 'ExportNamedDeclaration' ? stmt.declaration : stmt;
      if (!decl) continue;
      if (decl.type === 'TSInterfaceDeclaration' || decl.type === 'TSTypeAliasDeclaration') {
        env.types.set(decl.id.name, { file, node: decl });
      } else if ((decl.type === 'TSDeclareFunction' || decl.type === 'FunctionDeclaration') && decl.id?.name) {
        localValues.set(decl.id.name, decl);
      } else if (decl.type === 'VariableDeclaration') {
        for (const d of decl.declarations) {
          if (d.id?.type === 'Identifier') localValues.set(d.id.name, d);
        }
      }
    }

    for (const stmt of parsed.program.body) {
      if (stmt.type === 'ImportDeclaration' && stmt.source?.value) {
        const target = resolveDtsImport(file, stmt.source.value);
        if (!target) continue;
        const targetEnv = loadFile(target);
        for (const sp of stmt.specifiers ?? []) {
          if (sp.type !== 'ImportSpecifier') continue;
          const imported = targetEnv.types.get(sp.imported.name);
          if (imported) env.types.set(sp.local.name, imported);
        }
        continue;
      }
      if (stmt.type === 'ExportAllDeclaration' && stmt.source?.value) {
        const target = resolveDtsImport(file, stmt.source.value);
        if (!target) continue;
        const targetEnv = loadFile(target);
        for (const [k, v] of targetEnv.types) if (!env.types.has(k)) env.types.set(k, v);
        for (const [k, v] of targetEnv.values) env.values.set(k, v);
        continue;
      }
      if (stmt.type !== 'ExportNamedDeclaration') continue;
      if (stmt.source?.value) {
        const target = resolveDtsImport(file, stmt.source.value);
        if (!target) continue;
        const targetEnv = loadFile(target);
        for (const sp of stmt.specifiers ?? []) {
          const exportedName = sp.exported.name;
          const localName = sp.local.name;
          if (sp.exportKind !== 'type' && targetEnv.values.has(localName)) {
            env.values.set(exportedName, targetEnv.values.get(localName)!);
          }
          if (targetEnv.types.has(localName) && !env.types.has(exportedName)) {
            env.types.set(exportedName, targetEnv.types.get(localName)!);
          }
        }
      } else {
        if (stmt.declaration) {
          const d = stmt.declaration;
          if ((d.type === 'TSDeclareFunction' || d.type === 'FunctionDeclaration') && d.id?.name) {
            env.values.set(d.id.name, { file, node: d });
          } else if (d.type === 'VariableDeclaration') {
            for (const vd of d.declarations) {
              if (vd.id?.type === 'Identifier') env.values.set(vd.id.name, { file, node: vd });
            }
          }
        }
        for (const sp of stmt.specifiers ?? []) {
          if (sp.exportKind === 'type') continue;
          const v = localValues.get(sp.local.name);
          if (v) env.values.set(sp.exported.name, { file, node: v });
        }
      }
    }
    return env;
  };

  const collectClassProps = (file: string, node: any, out: Set<string>, seen = new Set<string>()): void => {
    if (!node || typeof node !== 'object') return;
    switch (node.type) {
      case 'TSInterfaceDeclaration':
        for (const m of node.body?.body ?? []) collectClassProps(file, m, out, seen);
        for (const e of node.extends ?? []) collectClassProps(file, e, out, seen);
        return;
      case 'TSInterfaceHeritage':
        collectClassProps(
          file,
          { type: 'TSTypeReference', typeName: node.expression, typeArguments: node.typeArguments },
          out,
          seen,
        );
        return;
      case 'TSImportType': {
        const target = typeof node.source?.value === 'string' ? resolveDtsImport(file, node.source.value) : null;
        const qual = node.qualifier;
        const name = qual?.type === 'Identifier' ? qual.name : qual?.right?.name;
        if (!target || !name) return;
        const key = `${target}:${name}`;
        if (seen.has(key)) return;
        seen.add(key);
        const ref = loadFile(target).types.get(name);
        if (ref) collectClassProps(ref.file, ref.node, out, seen);
        return;
      }
      case 'TSTypeAliasDeclaration':
        collectClassProps(file, node.typeAnnotation, out, seen);
        return;
      case 'TSPropertySignature': {
        const key = node.key?.name ?? node.key?.value;
        if (typeof key === 'string' && isExhaustiveClassProp(key)) out.add(key);
        return;
      }
      case 'TSTypeLiteral':
        for (const m of node.members ?? []) collectClassProps(file, m, out, seen);
        return;
      case 'TSIntersectionType':
      case 'TSUnionType':
        for (const t of node.types ?? []) collectClassProps(file, t, out, seen);
        return;
      case 'TSIndexedAccessType':
        // e.g. import('octane/jsx-runtime').JSX.IntrinsicElements['svg'] — intrinsic elements accept class/className.
        if (
          node.objectType?.typeName?.right?.name === 'IntrinsicElements' ||
          node.objectType?.qualifier?.right?.name === 'IntrinsicElements'
        ) {
          out.add('class');
          out.add('className');
        }
        return;
      case 'Identifier':
      case 'TSTypeReference': {
        const name = node.type === 'Identifier' ? node.name : node.typeName?.name;
        if (!name) return;
        const typeArgs = node.typeArguments?.params ?? node.typeParameters?.params ?? [];
        if (name === 'Omit' && typeArgs.length >= 2) {
          const omitted = new Set<string>();
          const collectLiterals = (t: any) => {
            if (!t) return;
            if (t.type === 'TSLiteralType' && typeof t.literal?.value === 'string') omitted.add(t.literal.value);
            if (t.type === 'TSUnionType') for (const sub of t.types) collectLiterals(sub);
          };
          collectLiterals(typeArgs[1]);
          const inner = new Set<string>();
          collectClassProps(file, typeArgs[0], inner, seen);
          for (const k of inner) if (!omitted.has(k)) out.add(k);
          return;
        }
        if (name === 'Pick' && typeArgs.length >= 2) {
          const picked = new Set<string>();
          const collectLiterals = (t: any) => {
            if (!t) return;
            if (t.type === 'TSLiteralType' && typeof t.literal?.value === 'string') picked.add(t.literal.value);
            if (t.type === 'TSUnionType') for (const sub of t.types) collectLiterals(sub);
          };
          collectLiterals(typeArgs[1]);
          const inner = new Set<string>();
          collectClassProps(file, typeArgs[0], inner, seen);
          for (const k of inner) if (picked.has(k)) out.add(k);
          return;
        }
        const ref = loadFile(file).types.get(name);
        if (!ref) return;
        const key = `${ref.file}:${name}`;
        if (seen.has(key)) return;
        seen.add(key);
        collectClassProps(ref.file, ref.node, out, seen);
        return;
      }
      default:
        return;
    }
  };

  const firstParamType = (decl: any): any => {
    if (decl.type === 'TSDeclareFunction' || decl.type === 'FunctionDeclaration') {
      return decl.params?.[0]?.typeAnnotation?.typeAnnotation;
    }
    if (decl.type === 'VariableDeclarator') {
      const ann = decl.id?.typeAnnotation?.typeAnnotation;
      if (ann?.type === 'TSTypeLiteral') {
        const callSig = ann.members?.find((m: any) => m.type === 'TSCallSignatureDeclaration');
        return callSig?.params?.[0]?.typeAnnotation?.typeAnnotation;
      }
      if (ann?.type === 'TSFunctionType') return ann.params?.[0]?.typeAnnotation?.typeAnnotation;
    }
    return null;
  };

  const entryEnv = loadFile(entryDts);
  const found = new Map<string, string[]>();
  for (const [name, { file, node }] of entryEnv.values) {
    if (!/^[A-Z]/.test(name)) continue;
    const paramType = firstParamType(node);
    if (!paramType) continue;
    const props = new Set<string>();
    collectClassProps(file, paramType, props);
    if (props.size > 0) found.set(name, [...props].sort());
  }
  return new Map([...found.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * Inspect a .tsrx module AST (following local .tsrx re-exports, conditional exports, and JSX spread
 * forwarding) and return every exported PascalCase component mapped to all `class`, `className`,
 * and `*Class`/`*ClassName` props read on its props parameter.
 */
function classPropsByExportFromTsrx(tsrxPath: string, seen = new Set<string>()): Map<string, string[]> {
  const fullPath = resolve(tsrxPath);
  if (seen.has(fullPath)) return new Map();
  seen.add(fullPath);
  const parsed = parseSync(fullPath, readFileSync(fullPath, 'utf8'), { lang: 'tsrx' });
  assert.equal(parsed.errors.length, 0, `${fullPath} failed to parse`);

  const localFns = new Map<string, any>();
  const importedTsrx = new Map<string, { file: string; imported: string }>();
  for (const stmt of parsed.program.body) {
    if (stmt.type === 'FunctionDeclaration' && stmt.id?.name) {
      localFns.set(stmt.id.name, stmt);
    } else if (
      stmt.type === 'ExportNamedDeclaration' &&
      stmt.declaration?.type === 'FunctionDeclaration' &&
      stmt.declaration.id?.name
    ) {
      localFns.set(stmt.declaration.id.name, stmt.declaration);
    } else if (
      stmt.type === 'ImportDeclaration' &&
      typeof stmt.source?.value === 'string' &&
      stmt.source.value.startsWith('.') &&
      stmt.source.value.endsWith('.tsrx')
    ) {
      const target = resolve(dirname(fullPath), stmt.source.value);
      for (const sp of stmt.specifiers ?? []) {
        if (sp.type === 'ImportSpecifier')
          importedTsrx.set(sp.local.name, { file: target, imported: sp.imported.name });
      }
    }
  }

  const collectReads = (node: any, paramName: string, out: Set<string>): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const c of node) collectReads(c, paramName, out);
      return;
    }
    if (node.type === 'MemberExpression' && node.object?.type === 'Identifier' && node.object.name === paramName) {
      const prop = node.computed
        ? node.property?.type === 'Literal' && typeof node.property.value === 'string'
          ? node.property.value
          : null
        : node.property?.name;
      if (prop && isExhaustiveClassProp(prop)) out.add(prop);
    }
    // Follow `<ImportedOrLocal {...props} />` forwarding.
    if (
      node.type === 'JSXElement' &&
      node.openingElement?.name?.type === 'JSXIdentifier' &&
      node.openingElement.attributes?.some(
        (a: any) =>
          a.type === 'JSXSpreadAttribute' && a.argument?.type === 'Identifier' && a.argument.name === paramName,
      )
    ) {
      const targetName = node.openingElement.name.name;
      if (localFns.has(targetName)) {
        for (const p of fnClassProps(localFns.get(targetName))) out.add(p);
      } else {
        const imp = importedTsrx.get(targetName);
        if (imp) {
          for (const p of classPropsByExportFromTsrx(imp.file, new Set(seen)).get(imp.imported) ?? []) out.add(p);
        }
      }
    }
    for (const k in node) {
      if (k === 'parent') continue;
      collectReads(node[k], paramName, out);
    }
  };

  const fnClassProps = (fn: any): string[] => {
    const param = fn?.params?.[0];
    if (param?.type !== 'Identifier') return [];
    const props = new Set<string>();
    collectReads(fn.body, param.name, props);
    return [...props].sort();
  };

  const exprClassProps = (expr: any): string[] => {
    if (!expr || typeof expr !== 'object') return [];
    if (expr.type === 'Identifier') return localFns.has(expr.name) ? fnClassProps(localFns.get(expr.name)) : [];
    if (expr.type === 'ConditionalExpression') {
      const left = exprClassProps(expr.consequent);
      const right = exprClassProps(expr.alternate);
      if (left.length === 0 || right.length === 0) return [];
      return [...new Set([...left, ...right])].sort();
    }
    return [];
  };

  const found = new Map<string, string[]>();
  for (const stmt of parsed.program.body) {
    if (stmt.type !== 'ExportNamedDeclaration') continue;
    if (stmt.source?.value && stmt.source.value.startsWith('.') && stmt.source.value.endsWith('.tsrx')) {
      const target = resolve(dirname(fullPath), stmt.source.value);
      const targetProps = classPropsByExportFromTsrx(target, new Set(seen));
      for (const sp of stmt.specifiers ?? []) {
        const exported = sp.exported?.name;
        const local = sp.local?.name;
        const props = exported && /^[A-Z]/.test(exported) ? targetProps.get(local) : undefined;
        if (props && props.length > 0) found.set(exported, props);
      }
      continue;
    }
    if (stmt.declaration?.type === 'FunctionDeclaration') {
      const name: string | undefined = stmt.declaration.id?.name;
      if (name && /^[A-Z]/.test(name)) {
        const props = fnClassProps(stmt.declaration);
        if (props.length > 0) found.set(name, props);
      }
    } else if (stmt.declaration?.type === 'VariableDeclaration') {
      for (const decl of stmt.declaration.declarations ?? []) {
        const name: string | undefined = decl.id?.name;
        if (name && /^[A-Z]/.test(name)) {
          const props = exprClassProps(decl.init);
          if (props.length > 0) found.set(name, props);
        }
      }
    }
  }
  return new Map([...found.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

test('every export and every *Class/*ClassName prop of @bake-native/octane, /ui, /ui/swift-ui, /screens, and react-native is scoped', () => {
  // 1. @bake-native/octane root exports (.d.ts inspection + runtime keyboard.tsrx verification)
  const rootClassProps = classPropsByExportFromDts(join(octaneSrcDir, 'index.d.ts'));
  const rootClassExports = [...rootClassProps.keys()];
  assert.ok(
    rootClassExports.length >= 20,
    `expected >= 20 root class-accepting exports, got ${rootClassExports.length}`,
  );
  assert.deepEqual(rootClassProps.get('KeyboardAwareScrollView'), [
    'class',
    'className',
    'contentContainerClass',
    'contentContainerClassName',
  ]);
  const keyboardTsrxProps = classPropsByExportFromTsrx(join(octaneSrcDir, 'keyboard.tsrx'));
  assert.deepEqual(
    keyboardTsrxProps.get('KeyboardAwareScrollView'),
    rootClassProps.get('KeyboardAwareScrollView'),
    'keyboard.tsrx and keyboard.d.ts class props diverged',
  );
  const rootScoped = SCOPED_COMPONENTS['@bake-native/octane'];
  const missingRoot = rootClassExports.filter((name) => name !== 'Svg' && !rootScoped.has(name));
  assert.deepEqual(
    missingRoot,
    [],
    `missing @bake-native/octane exports from SCOPED_COMPONENTS: ${missingRoot.join(', ')}`,
  );

  // 2. @bake-native/octane/ui exports (.d.ts + UI_COMPONENTS metadata + runtime elements.tsrx inspection)
  const uiDtsClassProps = classPropsByExportFromDts(join(octaneSrcDir, 'ui/index.d.ts'));
  const uiTsrxClassProps = classPropsByExportFromTsrx(join(octaneSrcDir, 'ui/elements.tsrx'));
  const uiDtsClassExports = [...uiDtsClassProps.keys()];
  const uiTsrxClassExports = [...uiTsrxClassProps.keys()];
  const uiMetaClassExports = Object.entries(UI_COMPONENTS as Record<string, { props: string[] }>)
    .filter(([, spec]) => spec.props.some(isExhaustiveClassProp))
    .map(([name]) => name)
    .sort();
  assert.deepEqual(
    uiDtsClassExports,
    uiMetaClassExports,
    '@bake-native/octane/ui .d.ts and UI_COMPONENTS class props diverged',
  );
  assert.deepEqual(
    uiTsrxClassExports,
    uiMetaClassExports,
    '@bake-native/octane/ui elements.tsrx and UI_COMPONENTS class props diverged',
  );
  assert.deepEqual(uiDtsClassExports, ['Picker', 'Slider']);
  const uiScoped = SCOPED_COMPONENTS['@bake-native/octane/ui'];
  const missingUi = uiDtsClassExports.filter((name) => !uiScoped.has(name));
  assert.deepEqual(
    missingUi,
    [],
    `missing @bake-native/octane/ui exports from SCOPED_COMPONENTS: ${missingUi.join(', ')}`,
  );

  // 3. @bake-native/octane/ui/swift-ui exports (AST inspection of swift-ui/index.tsrx)
  const swiftClassProps = classPropsByExportFromTsrx(join(octaneSrcDir, 'swift-ui/index.tsrx'));
  const swiftClassExports = [...swiftClassProps.keys()];
  assert.deepEqual(swiftClassExports, ['BakeView', 'Host']);
  const swiftScoped = SCOPED_COMPONENTS['@bake-native/octane/ui/swift-ui'];
  const missingSwift = swiftClassExports.filter((name) => !swiftScoped.has(name));
  assert.deepEqual(
    missingSwift,
    [],
    `missing @bake-native/octane/ui/swift-ui exports from SCOPED_COMPONENTS: ${missingSwift.join(', ')}`,
  );

  // 4. @bake-native/octane/screens exports (.d.ts + runtime .tsrx inspection — currently none accept class/className)
  assert.deepEqual([...classPropsByExportFromDts(join(octaneSrcDir, 'screen-stack.d.ts')).keys()], []);
  assert.deepEqual([...classPropsByExportFromTsrx(join(octaneSrcDir, 'screen-stack.tsrx')).keys()], []);

  // 5. react-native Tier 1 component exports
  const rnScoped = SCOPED_COMPONENTS['react-native'];
  const rnExpected = [...RN_TIER1_EXPORTS].filter((name) => rootClassExports.includes(name) || name === 'SectionList');
  const missingRn = rnExpected.filter((name) => !rnScoped.has(name));
  assert.deepEqual(
    missingRn,
    [],
    `missing react-native Tier 1 exports from SCOPED_COMPONENTS: ${missingRn.join(', ')}`,
  );

  // 6. Verify every discovered class prop (including *Class / *ClassName) compiles with the scope hash
  //    for both named imports and namespace imports on web and native
  const checks: [string, string, string[]][] = [
    ...[...rootClassProps.entries()].map(([name, props]): [string, string, string[]] => [
      '@bake-native/octane',
      name,
      props,
    ]),
    ...[...uiDtsClassProps.entries()].map(([name, props]): [string, string, string[]] => [
      '@bake-native/octane/ui',
      name,
      props,
    ]),
    ...[...swiftClassProps.entries()].map(([name, props]): [string, string, string[]] => [
      '@bake-native/octane/ui/swift-ui',
      name,
      props,
    ]),
    ...rnExpected.map((name): [string, string, string[]] => [
      'react-native',
      name,
      rootClassProps.get(name) ?? ['class', 'className'],
    ]),
  ];
  for (const [pkg, name, props] of checks) {
    for (const propName of props) {
      const namedSource = `import { ${name} } from '${pkg}';

export function App() @{
  <>
    <style>.box { color: red; }</style>
    <${name} ${propName}="box" />
  </>
}
`;
      const nsSource = `import * as Ns from '${pkg}';

export function App() @{
  <>
    <style>.box { color: red; }</style>
    <Ns.${name} ${propName}="box" />
  </>
}
`;
      for (const [kind, source] of [
        ['named', namedSource],
        ['namespace', nsSource],
      ] as const) {
        for (const target of ['web', 'ios'] as const) {
          const lowered = lower(source, target);
          assert.ok(lowered, `${target} (${kind}): ${pkg}#${name}.${propName} was not rewritten inside <style>`);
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
          const hash = /\.box\.(tsrx-[\da-f]+)/.exec(compiled.code)?.[1];
          assert.ok(hash, `${target} (${kind}): ${pkg}#${name}.${propName} missing scoped CSS hash`);
          const hasScopedClass = compiled.code.includes(`${hash} box`) || compiled.code.includes(`box ${hash}`);
          assert.ok(
            hasScopedClass,
            `${target} (${kind}): ${pkg}#${name}.${propName} did not receive scope hash ${hash}`,
          );
        }
      }
    }
  }

  // 7. Non-class UI/SwiftUI components (including Text, Button, Header, TabBar, Link) stay untouched
  for (const [pkg, name] of [
    ['@bake-native/octane/ui', 'Text'],
    ['@bake-native/octane/ui', 'Button'],
    ['@bake-native/octane/ui', 'Header'],
    ['@bake-native/octane/ui', 'TabBar'],
    ['@bake-native/octane/ui', 'BottomSheet'],
    ['@bake-native/octane/ui', 'Switch'],
    ['@bake-native/octane/ui/swift-ui', 'Link'],
    ['@bake-native/octane/ui/swift-ui', 'Toggle'],
    ['@bake-native/octane/ui/swift-ui', 'TextField'],
  ] as const) {
    const source = `import { ${name} } from '${pkg}';

export function App() @{
  <>
    <style>.box { color: red; }</style>
    <${name} />
  </>
}
`;
    assert.equal(lower(source, 'ios'), null, `${pkg}#${name} does not accept class and must not be rewritten`);
  }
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

test.each(refCases)('checks <$tag> $expression', ({ tag, expression, member }) => {
  assert.throws(
    () => lower(primitiveSource(tag, expression, true)),
    (error: Error) => error.message.includes('element-ref-member') && error.message.includes('.' + member),
  );
});
test.each(refReplacements)('the error for $use on a View ref names its replacement', ({ use, names }) => {
  assert.throws(
    () => lower(primitiveSource('view', 'box.current.' + use, true)),
    (error: Error) => names.every((name) => error.message.includes(name)),
  );
  lower(primitiveSource('view', 'event.currentTarget.' + use, true));
});
test.each(scrollWrites)('refuses $body and names scrollTo', ({ body, member, tag = 'view' }) => {
  const source = primitiveSource(tag, body, true);
  assert.throws(
    () => lower(source),
    (error: Error) =>
      error.message.includes('element-scroll-write') &&
      error.message.includes('.' + member) &&
      /Instead: call scrollTo\(\{ (top|left): … \}\)/.test(error.message),
  );
  lower(source, 'web');
});
test('keeps reading a scroll offset, scrollTo and a write in a web branch', () => {
  lower(primitiveSource('view', scrollReads, true));
});
test('keeps ViewRef writers, event handles, feature tests and web branches', () => {
  lower(primitiveSource('view', valid, true));
  lower(primitiveSource('view', 'box.current.matches()', true), 'web');
});

test('checks callback refs on imported primitives and ignores a local component', () => {
  for (const [imports, tag] of [
    ["import { View as Box } from '@bake-native/octane';", 'Box'],
    ["import * as UI from '@bake-native/octane';", 'UI.View'],
  ]) {
    assert.throws(
      () => lower(screen('<' + tag + ' ref={el => el?.getBoundingClientRect()} />', imports)),
      /element-ref-member/,
    );
  }
  lower(screen('<Box ref={el => el?.getBoundingClientRect()} />', 'function Box() @{ <view/> }'));
});

test.each(guardCases)('ref guard $name on $target, live=$live', ({ body, target, live }) => {
  const source = primitiveSource('view', body, true);
  if (!live) return void lower(source, target);
  const line = source.slice(0, source.indexOf('.matches')).split('\n').length;
  assert.throws(
    () => lower(source, target),
    (e: Error) => e.message.includes('App.tsrx:' + line + ':') && e.message.includes('element-ref-member'),
  );
});

test('a View whose shorthand stands next to one of its sides stays a component, which splits it', () => {
  for (const target of ['ios', 'web']) {
    for (const style of [
      '{ padding: props.n, paddingTop: 4 }',
      "{ 'marginLeft': 7, color: 'red', margin: props.n }",
      "{ padding: 'var(--pad)', paddingBottom: 4 }",
    ])
      assert.equal(lower(screen(`  <View style={${style}} />`), target), null, `${target} ${style}`);
    for (const style of ['{ padding: props.n, marginTop: 4 }', '{ paddingTop: props.n, paddingLeft: 4 }'])
      assert.equal(lower(screen(`  <View style={${style}} />`), target)?.count, 1, `${target} ${style}`);
  }
});

test('a refused tag goes only when the compiler cannot compile the file with it', () => {
  const code = screen('  <view>\n    <style\n      title={a}\n    >{css}</style><br /><View>a</View>\n  </view>', '');
  const lowered = (compile?: (code: string) => unknown) => {
    const refused: string[] = [];
    const refuse = (error: any) => refused.push(error.subject);
    const result = lowerViews(code, '/app/src/App.tsrx', 'ios', false, { refuse, compile });
    assert.deepEqual(refused, ['style', 'br'], 'each is refused once');
    return result.code;
  };
  const fails = () => {
    throw new Error('no');
  };
  assert.equal(
    lowered(() => {}),
    lowered(),
  );
  assert.match(lowered(), /<style\n      title={a}\n    >{css}<\/style><br \/>/);
  assert.match(lowered(fails), /    <>\n\n{css}<\/><><\/><bake-container>a<\/bake-container>\n/);
  assert.equal(lowered(fails).split('\n').length, code.split('\n').length);
});

test('a refused tag in an attribute of another one goes with it', () => {
  const code = screen('  <view><br title={<style>{css}</style>}>a</br></view>', '');
  const compile = () => {
    throw new Error('no');
  };
  const { code: out } = lowerViews(code, '/app/src/App.tsrx', 'ios', false, { refuse() {}, compile });
  assert.match(out, /<bake-container><>a<\/><\/bake-container>/);
});

// What the author did not write is no error of the app: a fragment stands everywhere where such a tag stands.
test.each(['ios', 'web'])('%s: a file without its refused tags has no new error', (target) => {
  const tags = [
    '<style>{a}</style>',
    '<style title={a} key={a}>{a}</style>',
    '<img>a</img>',
    '<br><text>a</text></br>',
    '<textarea><text>a</text></textarea>',
    '<title key={a}>a</title>',
    '<meta key={a} ref={a} {...a} />',
  ];
  const places: ((tag: string) => string)[] = [
    (tag) => tag,
    (tag) => `<view>${tag}</view>`,
    (tag) => `<text>a${tag}b</text>`,
    (tag) => `<svg viewBox="0 0 1 1"><g>${tag}</g></svg>`,
    (tag) => `@if (a) { ${tag} } @else { ${tag} }`,
    (tag) => `<view>@for (const x of a; key x) { ${tag} }</view>`,
    (tag) => `<view>@switch (a) { @case 1: { ${tag} } @default: { ${tag} } }</view>`,
    (tag) => `<view>@try { ${tag} } @catch (e) { ${tag} }</view>`,
    (tag) => `<view>{a.map((x) => ${tag})}{a && ${tag}}{a ? ${tag} : ${tag}}</view>`,
    (tag) => `<Box icon={${tag}}>{() => ${tag}}</Box>`,
    (tag) => `<>${tag}${tag}</>`,
    (tag) => `<view><div>${tag}</div></view>`,
    (tag) => `<view><text class="a">a</text><view>${tag}</view><style>.a { color: red }</style></view>`,
  ];
  const compiled = (code: string) =>
    target === 'web'
      ? compile(code, '/app/src/App.tsrx', { mode: 'client', hmr: false })
      : compileNative(code, 'App.tsrx');
  let failed = 0;
  for (const place of places)
    for (const tag of tags) {
      const code = screen(place(tag), "import { Box } from './Box.tsrx';\nconst a = [1];");
      const count = (text: string) => {
        try {
          return compiled(text);
        } catch (error) {
          failed++;
          throw error;
        }
      };
      const lowered = lowerViews(code, '/app/src/App.tsrx', target, false, { refuse() {}, compile: count });
      assert.doesNotThrow(() => compiled(lowered?.code ?? code), code);
    }
  assert.ok(failed > 20, `the compiler refuses such tags: ${failed}`);
});
