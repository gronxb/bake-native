// pnpm exec vitest run packages/octane/src/lower-views.test.ts
//
// The build-time rewrite of pass-through `View` and `Text` uses to host elements: what it rewrites,
// what stays a component, and that it moves no line.
import assert from 'node:assert/strict';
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

test('local style bindings (const style and { style } parameter) do not collide with lowered style() scoping', () => {
  const compileTarget = (source: string, target: 'web' | 'ios') => {
    const lowered = lower(source, target);
    assert.ok(lowered, `${target}: expected scoped lowering`);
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
    assert.doesNotMatch(compiled.code, /\bstyle\s*\(/, `${target}: compiled JS must not emit runtime style() calls`);
    return compiled.code;
  };

  const evaluateComponent = (compiledCode: string, exportName: string, target: 'web' | 'ios', props?: any) => {
    const calls: { component: unknown; props: Record<string, unknown> }[] = [];
    const View = Symbol('View');
    const normalizeClass = (v: unknown) =>
      Array.isArray(v) ? v.filter(Boolean).join(' ') : typeof v === 'string' ? v : '';
    const body = compiledCode
      .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
      .replace(new RegExp(`export\\s+const\\s+${exportName}\\s*=`), `const ${exportName} =`);
    const runtime =
      target === 'web'
        ? {
            _$injectStyle: () => {},
            _$markWarm: (fn: any) => fn,
            _$registerWarmPlan: () => {},
            _$warmChild: () => {},
            _$componentSlot: (
              _s: any,
              _i: any,
              _p: any,
              component: unknown,
              componentProps: Record<string, unknown>,
            ) => {
              calls.push({ component, props: componentProps });
            },
            View,
            bakeNormalizeClass: normalizeClass,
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
            View,
            bakeNormalizeClass: normalizeClass,
          };
    const fn = new Function(...Object.keys(runtime), `${body}\nreturn ${exportName};`)(...Object.values(runtime));
    if (target === 'web') fn(props ?? {}, { block: { parentNode: null, endMarker: null } });
    else fn(props ?? {});
    return { calls, View };
  };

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

const octaneSrcDir = dirname(fileURLToPath(import.meta.url));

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
 * PascalCase component whose props type declares or inherits `class` or `className`.
 */
function classAcceptingExportsFromDts(entryDts: string): string[] {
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

  const hasClassProp = (file: string, node: any, seen = new Set<string>()): boolean => {
    if (!node || typeof node !== 'object') return false;
    switch (node.type) {
      case 'TSInterfaceDeclaration':
        if (node.body?.body?.some((m: any) => hasClassProp(file, m, seen))) return true;
        return Boolean(node.extends?.some((e: any) => hasClassProp(file, e, seen)));
      case 'TSInterfaceHeritage':
        return hasClassProp(
          file,
          { type: 'TSTypeReference', typeName: node.expression, typeArguments: node.typeArguments },
          seen,
        );
      case 'TSImportType': {
        const target = typeof node.source?.value === 'string' ? resolveDtsImport(file, node.source.value) : null;
        const qual = node.qualifier;
        const name = qual?.type === 'Identifier' ? qual.name : qual?.right?.name;
        if (!target || !name) return false;
        const key = `${target}:${name}`;
        if (seen.has(key)) return false;
        seen.add(key);
        const ref = loadFile(target).types.get(name);
        return ref ? hasClassProp(ref.file, ref.node, seen) : false;
      }
      case 'TSTypeAliasDeclaration':
        return hasClassProp(file, node.typeAnnotation, seen);
      case 'TSPropertySignature': {
        const key = node.key?.name ?? node.key?.value;
        return key === 'class' || key === 'className';
      }
      case 'TSTypeLiteral':
        return Boolean(node.members?.some((m: any) => hasClassProp(file, m, seen)));
      case 'TSIntersectionType':
      case 'TSUnionType':
        return Boolean(node.types?.some((t: any) => hasClassProp(file, t, seen)));
      case 'TSIndexedAccessType':
        // e.g. import('octane/jsx-runtime').JSX.IntrinsicElements['svg'] — intrinsic elements accept class/className.
        return (
          node.objectType?.typeName?.right?.name === 'IntrinsicElements' ||
          node.objectType?.qualifier?.right?.name === 'IntrinsicElements'
        );
      case 'Identifier':
      case 'TSTypeReference': {
        const name = node.type === 'Identifier' ? node.name : node.typeName?.name;
        if (!name) return false;
        const typeArgs = node.typeArguments?.params ?? node.typeParameters?.params ?? [];
        if (name === 'Omit' && typeArgs.length >= 2) {
          const omitted = new Set<string>();
          const collectLiterals = (t: any) => {
            if (!t) return;
            if (t.type === 'TSLiteralType' && typeof t.literal?.value === 'string') omitted.add(t.literal.value);
            if (t.type === 'TSUnionType') for (const sub of t.types) collectLiterals(sub);
          };
          collectLiterals(typeArgs[1]);
          if (omitted.has('class') && omitted.has('className')) return false;
          return hasClassProp(file, typeArgs[0], seen);
        }
        if (name === 'Pick' && typeArgs.length >= 2) {
          const picked = new Set<string>();
          const collectLiterals = (t: any) => {
            if (!t) return;
            if (t.type === 'TSLiteralType' && typeof t.literal?.value === 'string') picked.add(t.literal.value);
            if (t.type === 'TSUnionType') for (const sub of t.types) collectLiterals(sub);
          };
          collectLiterals(typeArgs[1]);
          return (picked.has('class') || picked.has('className')) && hasClassProp(file, typeArgs[0], seen);
        }
        const ref = loadFile(file).types.get(name);
        if (!ref) return false;
        const key = `${ref.file}:${name}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return hasClassProp(ref.file, ref.node, seen);
      }
      default:
        return false;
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
  const found: string[] = [];
  for (const [name, { file, node }] of entryEnv.values) {
    if (!/^[A-Z]/.test(name)) continue;
    const paramType = firstParamType(node);
    if (paramType && hasClassProp(file, paramType)) found.push(name);
  }
  return found.sort();
}

/** Inspect a .tsrx module AST and return every exported PascalCase function that reads `.class` or `.className` on its props parameter. */
function classAcceptingExportsFromTsrx(tsrxPath: string): string[] {
  const parsed = parseSync(tsrxPath, readFileSync(tsrxPath, 'utf8'), { lang: 'tsrx' });
  assert.equal(parsed.errors.length, 0, `${tsrxPath} failed to parse`);
  const found: string[] = [];
  const readsClassProp = (node: any, paramName: string): boolean => {
    if (!node || typeof node !== 'object') return false;
    if (Array.isArray(node)) return node.some((c) => readsClassProp(c, paramName));
    if (
      node.type === 'MemberExpression' &&
      !node.computed &&
      node.object?.type === 'Identifier' &&
      node.object.name === paramName &&
      (node.property?.name === 'class' || node.property?.name === 'className')
    )
      return true;
    for (const k in node) {
      if (k === 'parent') continue;
      if (readsClassProp(node[k], paramName)) return true;
    }
    return false;
  };
  for (const stmt of parsed.program.body) {
    if (stmt.type !== 'ExportNamedDeclaration' || stmt.declaration?.type !== 'FunctionDeclaration') continue;
    const fn = stmt.declaration;
    const name: string | undefined = fn.id?.name;
    if (!name || !/^[A-Z]/.test(name)) continue;
    const param = fn.params?.[0];
    if (param?.type === 'Identifier' && readsClassProp(fn.body, param.name)) found.push(name);
  }
  return found.sort();
}

test('every export of @bake-native/octane, /ui, /ui/swift-ui, /screens, and react-native that accepts class/className is scoped', () => {
  // 1. @bake-native/octane root exports (.d.ts inspection)
  const rootClassExports = classAcceptingExportsFromDts(join(octaneSrcDir, 'index.d.ts'));
  assert.ok(
    rootClassExports.length >= 20,
    `expected >= 20 root class-accepting exports, got ${rootClassExports.length}`,
  );
  const rootScoped = SCOPED_COMPONENTS['@bake-native/octane'];
  const missingRoot = rootClassExports.filter((name) => name !== 'Svg' && !rootScoped.has(name));
  assert.deepEqual(
    missingRoot,
    [],
    `missing @bake-native/octane exports from SCOPED_COMPONENTS: ${missingRoot.join(', ')}`,
  );

  // 2. @bake-native/octane/ui exports (.d.ts + UI_COMPONENTS metadata + runtime elements.tsrx inspection)
  const uiDtsClassExports = classAcceptingExportsFromDts(join(octaneSrcDir, 'ui/index.d.ts'));
  const uiTsrxClassExports = classAcceptingExportsFromTsrx(join(octaneSrcDir, 'ui/elements.tsrx'));
  const uiMetaClassExports = Object.entries(UI_COMPONENTS as Record<string, { props: string[] }>)
    .filter(([, spec]) => spec.props.includes('class') || spec.props.includes('className'))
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
  assert.deepEqual(uiDtsClassExports, ['Picker']);
  const uiScoped = SCOPED_COMPONENTS['@bake-native/octane/ui'];
  const missingUi = uiDtsClassExports.filter((name) => !uiScoped.has(name));
  assert.deepEqual(
    missingUi,
    [],
    `missing @bake-native/octane/ui exports from SCOPED_COMPONENTS: ${missingUi.join(', ')}`,
  );

  // 3. @bake-native/octane/ui/swift-ui exports (AST inspection of swift-ui/index.tsrx)
  const swiftClassExports = classAcceptingExportsFromTsrx(join(octaneSrcDir, 'swift-ui/index.tsrx'));
  assert.deepEqual(swiftClassExports, ['BakeView', 'Host']);
  const swiftScoped = SCOPED_COMPONENTS['@bake-native/octane/ui/swift-ui'];
  const missingSwift = swiftClassExports.filter((name) => !swiftScoped.has(name));
  assert.deepEqual(
    missingSwift,
    [],
    `missing @bake-native/octane/ui/swift-ui exports from SCOPED_COMPONENTS: ${missingSwift.join(', ')}`,
  );

  // 4. @bake-native/octane/screens exports (.d.ts + runtime .tsrx inspection — currently none accept class/className)
  assert.deepEqual(classAcceptingExportsFromDts(join(octaneSrcDir, 'screen-stack.d.ts')), []);
  assert.deepEqual(classAcceptingExportsFromTsrx(join(octaneSrcDir, 'screen-stack.tsrx')), []);

  // 5. react-native Tier 1 component exports
  const rnScoped = SCOPED_COMPONENTS['react-native'];
  const rnExpected = [...RN_TIER1_EXPORTS].filter((name) => rootClassExports.includes(name) || name === 'SectionList');
  const missingRn = rnExpected.filter((name) => !rnScoped.has(name));
  assert.deepEqual(
    missingRn,
    [],
    `missing react-native Tier 1 exports from SCOPED_COMPONENTS: ${missingRn.join(', ')}`,
  );

  // 6. Verify every discovered class-accepting export compiles with the scope hash on both web and native
  const checks: [string, string][] = [
    ...rootClassExports.map((name): [string, string] => ['@bake-native/octane', name]),
    ...uiDtsClassExports.map((name): [string, string] => ['@bake-native/octane/ui', name]),
    ...swiftClassExports.map((name): [string, string] => ['@bake-native/octane/ui/swift-ui', name]),
    ...rnExpected.map((name): [string, string] => ['react-native', name]),
  ];
  for (const [pkg, name] of checks) {
    const source = `import { ${name} } from '${pkg}';

export function App() @{
  <>
    <style>.box { color: red; }</style>
    <${name} class="box" />
  </>
}
`;
    for (const target of ['web', 'ios'] as const) {
      const lowered = lower(source, target);
      assert.ok(lowered, `${target}: ${pkg}#${name} was not rewritten inside <style>`);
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
      assert.ok(hash, `${target}: ${pkg}#${name} missing scoped CSS hash`);
      const hasScopedClass = compiled.code.includes(`${hash} box`) || compiled.code.includes(`box ${hash}`);
      assert.ok(hasScopedClass, `${target}: ${pkg}#${name} did not receive scope hash ${hash}`);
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
    ['@bake-native/octane/ui', 'Slider'],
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
