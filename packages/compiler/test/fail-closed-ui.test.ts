import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { hostEmitIssues, swiftUiIssues, swiftUiTargetMessage, uiIssues } from '../src/fail-closed/ui-issues.ts';
import { SUPPORT } from '../src/fail-closed/support.ts';
import { SWIFT_UI_TARGETS, UI_COMPONENTS, UI_SCOPE, UI_SWIFT_STYLE_KEYS } from '../src/ui-scope.ts';

describe('fail-closed/ui-issues and ui-scope', () => {
  test('Slider accepts accessibilityLabel, style, class, and className and rejects undeclared props', () => {
    const check = (attrs: string, target = 'windows') =>
      uiIssues(`import { Slider } from '@bake-native/octane/ui'; const s = <Slider ${attrs} />;`, UI_SCOPE, target);
    assert.deepEqual(check('accessibilityLabel="Volume"'), []);
    for (const target of ['ios', 'android', 'mac', 'windows', 'web'])
      for (const attr of ['aria-hidden', 'aria-hidden={true}', 'aria-hidden="true"', 'aria-hidden={x}'])
        assert.deepEqual(check(attr, target), [], `${target} ${attr}`);
    assert.deepEqual(check('style={{ width: "100%" }} class="custom" className="alt"', 'web'), []);
    assert.deepEqual(check('style={{ width: "100%" }} class="custom" className="alt"', 'windows'), []);
    assert.deepEqual(check('style={{ width: 240 }}', 'ios'), []);
    assert.deepEqual(
      check('accessibilityHint="Volume"').map((i) => i.id),
      ['ui-prop'],
    );
  });

  test('Picker takes class, and not className, on every target', () => {
    for (const target of ['ios', 'android', 'mac', 'windows', 'web']) {
      const check = (attrs: string) =>
        uiIssues(`import { Picker } from '@bake-native/octane/ui'; const p = <Picker ${attrs} />;`, UI_SCOPE, target);
      assert.deepEqual(check('selectedValue="a" class="wide"'), [], target);
      assert.deepEqual(
        check('selectedValue="a" className="wide"').map((i) => [i.id, i.subject]),
        [['ui-prop', 'className']],
        target,
      );
    }
  });

  test('a Slider from the root of the package takes the same props as from /ui', () => {
    const imports = {
      "import { View, Slider } from '@bake-native/octane';": 'Slider',
      "import { Slider as Range } from '@bake-native/octane';": 'Range',
      "import * as Bake from '@bake-native/octane';": 'Bake.Slider',
    };
    for (const [line, tag] of Object.entries(imports))
      for (const target of ['ios', 'android', 'mac', 'windows', 'web']) {
        const check = (attrs: string) => uiIssues(`${line} const s = <${tag} value={1} ${attrs} />;`, UI_SCOPE, target);
        for (const prop of ['minimumTrackTintColor', 'minimumValue', 'onSlidingComplete', 'nonsense'])
          assert.deepEqual(
            check(`${prop}={x}`).map((i) => [i.id, i.subject]),
            [['ui-prop', prop]],
            `${line} ${target}`,
          );
        assert.deepEqual(check('aria-hidden={x}'), [], `${line} ${target}`);
        assert.match(check('minimumValue={1}')[0].message, /Instead: min \(ui-prop\)/);
        assert.match(check('thumbTintColor="red"')[0].message, /each platform draws the slider in its own colors/);
        assert.match(check('aria-label="Volume"')[0].message, /Instead: accessibilityLabel \(ui-prop\)/);
        assert.match(check('nonsense')[0].message, /Instead: one of .*\bmin, max, step\b/);
        // As on the other primitives of the root: any CSS, and a spread.
        assert.deepEqual(check('min={0} max={9} step={1} class="a" style={{ marginTop: 4, flex: 1 }} {...rest}'), []);
      }
    // A Button has no accessibilityLabel, so the message does not send there.
    const [button] = uiIssues(
      'import { Button } from \'@bake-native/octane/ui\'; const s = <Button aria-label="a" />;',
      UI_SCOPE,
    );
    assert.match(button.message, /Instead: one of children, label,/);
    // Another package's Slider, and the root's other components, are not this table's.
    assert.deepEqual(uiIssues("import { Slider } from './slider'; const s = <Slider nonsense />;", UI_SCOPE), []);
  });

  test('a prop that the Switch of the root does not have is refused, however the app names it', () => {
    const forms = {
      "import { Switch } from '@bake-native/octane';": 'Switch',
      "import { Switch as Toggle } from '@bake-native/octane';": 'Toggle',
      "import * as Bake from '@bake-native/octane';": 'Bake.Switch',
      '': 'switch',
    };
    for (const [line, tag] of Object.entries(forms))
      for (const target of ['ios', 'android', 'mac', 'windows', 'web']) {
        const check = (attrs: string) =>
          uiIssues(`${line} const s = <${tag} value={on} ${attrs} />;`, UI_SCOPE, target, true);
        for (const prop of ['label', 'checked', 'onChange', 'onPress', 'onLayout', 'id', 'nonsense'])
          assert.deepEqual(
            check(`${prop}={x}`).map((i) => [i.id, i.subject]),
            [['ui-prop', prop]],
            `${tag} ${target}`,
          );
        assert.match(
          check('nonsense')[0].message,
          /has no prop `nonsense`. Instead: one of value, onValueChange, disabled/,
        );
        // The color props have a refusal of their own (prop-unused), so they are not reported twice.
        assert.deepEqual(check('trackColor={x}'), []);
        assert.deepEqual(
          check(
            'onValueChange={set} disabled hidden name="a" formValue="b" class="c" style={{ margin: 4 }} nativeID="n" testID="t" accessibilityLabel="l" accessibilityRole="checkbox" aria-label="m" aria-describedby="d" data-kind="k" key="1" {...rest}',
          ),
          [],
        );
      }
    // The Switch of /ui is another component: it takes a label.
    assert.deepEqual(
      uiIssues('import { Switch } from \'@bake-native/octane/ui\'; const s = <Switch label="a" />;', UI_SCOPE),
      [],
    );
  });

  test('a lowercase tag is the component of the root', () => {
    const found = (code: string, tags = true) => uiIssues(code, UI_SCOPE, 'ios', tags).map((i) => i.subject);
    assert.deepEqual(found('const s = <slider minimumValue={1} max={9} />;'), ['minimumValue']);
    // Only where the renderer reads lowercase tags as its components, and not in a string.
    assert.deepEqual(found('const s = <slider minimumValue={1} />;', false), []);
    for (const quote of ["'", '"', '`'])
      assert.deepEqual(found(`const s = ${quote}<slider minimumValue="1" />${quote};`), []);
    assert.deepEqual(found('const s = <view nonsense />;'), []);
  });

  test('a tag in a string is text, and a tag beside text is a tag', () => {
    const imports = "import { Switch } from '@bake-native/octane'; import { Button } from '@bake-native/octane/ui';";
    const found = (code: string) => uiIssues(`${imports} ${code}`, UI_SCOPE, 'ios', true).map((i) => i.subject);
    for (const tag of ['slider', 'switch', 'Switch', 'Button']) {
      const bad = `<${tag} nonsense={1} />`;
      const text = {
        'in the middle of a string': `const s = "Use ${bad} for this";`,
        'in a template of several lines': `const s = \`Do not write\n  ${bad}\n  here\`;`,
        'in an attribute': `const s = <view testID="Use ${bad}" />;`,
        'in a comment': `/* ${bad} */ const s = <view />;`,
      };
      for (const [where, code] of Object.entries(text)) assert.deepEqual(found(code), [], `${tag} ${where}`);
      const tags = {
        'after an apostrophe': `const s = <view><text>Don't</text> ${bad}</view>;`,
        'between two apostrophes': `const s = <view><text>Don't</text> ${bad} <text>Can't</text></view>;`,
        'after a backtick': `const s = <view><text>a \` b</text> ${bad}</view>;`,
        'after an address': `const s = <view><text>https://a.b</text> ${bad}</view>;`,
        'inside a template': `const s = \`a \${render(${bad})} b\`;`,
        'beside the same text': `const s = <view><text>{"${bad.replaceAll('"', '')}"}</text>${bad}</view>;`,
      };
      for (const [where, code] of Object.entries(tags)) assert.deepEqual(found(code), ['nonsense'], `${tag} ${where}`);
    }
    // SVG has a <switch> of its own.
    assert.deepEqual(found('const s = <svg><switch id="a"><g /></switch></svg>;'), []);
  });

  test('validates @bake-native/octane/ui imports, props, values, spreads, and SwiftUI styles', () => {
    assert.ok(UI_COMPONENTS.Button.props.includes('variant'));
    assert.ok(UI_SWIFT_STYLE_KEYS.includes('padding'));

    const src = `
      import DefaultUi, { Button, Collapsible } from '@bake-native/octane/ui';
      export function View() {
        return (
          <Button
            variant="ghost"
            unknownProp={1}
            {...extra}
            style={{ color: 'red', padding: '1rem' }}
          />
        );
      }
    `;
    const issues = uiIssues(src, UI_SCOPE, 'ios');
    const ids = new Set(issues.map((i) => i.id));
    assert.ok(ids.has('ui-component'));
    assert.ok(ids.has('ui-prop'));
    assert.ok(ids.has('ui-prop-value'));
    assert.ok(ids.has('ui-spread'));
    assert.ok(ids.has('ui-style'));

    const clean = `
      import { Host, Button } from '@bake-native/octane/ui';
      // <Button bogus={1} />
      export function Ok() {
        return <Host><Button variant="filled" style={{ padding: 12 }} /></Host>;
      }
    `;
    assert.deepEqual(uiIssues(clean, UI_SCOPE, 'ios'), []);

    // Only iOS draws a Host's children with SwiftUI. Everywhere else their style is CSS.
    const css = `
      import { Host, Button } from '@bake-native/octane/ui';
      export function Ok() {
        return <Host><Button label="Save" style={{ marginTop: 12 }} /></Host>;
      }
    `;
    assert.deepEqual(
      ['ios', 'mac', 'windows', 'android', 'web'].map((t) => uiIssues(css, UI_SCOPE, t).map((i) => i.id)),
      [['ui-style'], [], [], [], []],
    );
  });

  test('a class on the Slider of /ui is an error on iOS only, and names both ways out', () => {
    const check = (jsx: string, target: string, from = '@bake-native/octane/ui') =>
      uiIssues(`import { Slider } from '${from}'; import * as UI from '${from}'; const s = ${jsx};`, UI_SCOPE, target);
    for (const name of ['class', 'className'])
      for (const jsx of [`<Slider ${name}="wide" />`, `<Slider ${name}={x} />`, `<UI.Slider ${name}="wide" />`]) {
        const found = check(jsx, 'ios');
        assert.deepEqual(
          found.map((i) => [i.id, i.subject]),
          [['ui-style', name]],
          jsx,
        );
        assert.match(
          found[0].message,
          /`style`, or `Slider` from the root of the package \(@bake-native\/octane\) outside a Host/,
        );
        for (const target of ['android', 'mac', 'windows', 'web']) assert.deepEqual(check(jsx, target), [], target);
        assert.deepEqual(check(jsx, 'ios', '@bake-native/octane'), [], 'the root draws it with CSS');
      }
  });

  test('detects SwiftUI imports, unsupported props, and target messages', () => {
    const src = `
      import { Host } from '@bake-native/octane/ui/swift-ui';
      export function S() { return <Host ignoreSafeArea />; }
    `;
    const res = swiftUiIssues(src, UI_SCOPE);
    assert.equal(res.imports.length, 1);
    assert.equal(res.issues.length, 1);
    assert.equal(res.issues[0].id, 'ui-swift-ui-prop');
    for (const target of ['android', 'mac'])
      assert.match(
        swiftUiTargetMessage('@bake-native/octane/ui/swift-ui', target, UI_SCOPE, 'Host'),
        new RegExp(`not supported on ${target}: .* only on ios \\(.*ui-swift-ui-target`),
      );
  });

  test('a systemImage beside a Menu.Label is an error, for the menu that has both', () => {
    const symbols = (jsx: string, names = '{ Menu, MenuLabel, Button }') =>
      swiftUiIssues(`import ${names} from '@bake-native/octane/ui/swift-ui';\n${jsx}`, UI_SCOPE).issues;
    const both = '<Menu label="More" systemImage="ellipsis"><Menu.Label><Button label=">" /></Menu.Label></Menu>';
    const [issue, ...rest] = symbols(both);
    assert.deepEqual([issue.id, issue.subject, rest.length], ['ui-swift-ui-prop', 'systemImage', 0]);
    assert.match(issue.message, /shows only that label.*Image with systemName/);
    assert.equal(symbols(both.replaceAll('Menu.Label', 'MenuLabel')).length, 1);
    assert.equal(symbols(both.replaceAll('Menu', 'S.Menu'), '* as S').length, 1);
    assert.equal(symbols(both.replaceAll('Menu', 'M'), '{ Menu as M, Button }').length, 1);
    for (const fine of [
      '<Menu systemImage="ellipsis"><Button label="Mute" /></Menu>',
      '<Menu label="More"><Menu.Label><Button label="a" /></Menu.Label></Menu>',
      '<Menu label="a"><Menu.Label>a</Menu.Label><Menu systemImage="bell"><Button label="b" /></Menu></Menu>',
      '<Menu systemImage="bell" /><Menu label="a"><Menu.Label>a</Menu.Label></Menu>',
    ])
      assert.deepEqual(symbols(fine), [], fine);
    assert.deepEqual(
      swiftUiIssues(`import { Menu } from './mine';\n${both}`, UI_SCOPE).issues,
      [],
      'a component of the app',
    );
  });

  test('a Menu with a Menu.Label needs a label that is not empty', () => {
    const missing = (jsx: string, names = '{ Menu, MenuLabel, Button }') =>
      swiftUiIssues(`import ${names} from '@bake-native/octane/ui/swift-ui';\n${jsx}`, UI_SCOPE).issues;
    const menu = (props: string, label = 'Menu.Label') =>
      `<Menu ${props}><${label}><Button label="a" /></${label}></Menu>`;
    for (const label of ['Menu.Label', 'MenuLabel'])
      for (const props of [
        '',
        'label=""',
        "label=' '",
        "label={''}",
        'label={``}',
        'label={undefined}',
        'modifiers={[name({ label: "a" }, on && label == "b")]}',
        'title="a label=b"',
      ]) {
        const source = menu(props, label);
        assert.deepEqual(
          missing(source).map((i) => [i.id, i.subject]),
          [['ui-swift-ui-prop', 'label']],
          source,
        );
      }
    assert.match(missing(menu(''))[0].message, /screen reader reads it as the name.*<Menu label="Chat options">/);
    assert.equal(missing(menu('').replaceAll('Menu', 'S.Menu'), '* as S').length, 1);
    assert.deepEqual(
      missing(menu('systemImage="bell"')).map((i) => i.subject),
      ['systemImage', 'label'],
    );
    for (const props of [
      'label="More"',
      'label={name}',
      "label={on ? 'a' : 'b'}",
      '{label}',
      '{...rest}',
      'disabled label="a"',
    ])
      assert.deepEqual(missing(menu(props)), [], props);
    assert.deepEqual(
      missing('<Menu systemImage="ellipsis"><Button label="Mute" /></Menu>'),
      [],
      'without a Menu.Label',
    );
  });

  test('the targets of SwiftUI are those of its elements in the support table', () => {
    assert.deepEqual(SWIFT_UI_TARGETS, SUPPORT.elements.supported['swiftui-*'].targets);
  });

  test('reports removed host.emit calls while ignoring comments and strings', () => {
    const src = [
      '// host.emit("comment")',
      'const s = "host.emit(1)";',
      'host.emit("ping", {});',
      'host?.emit("pong");',
    ].join('\n');
    const issues = hostEmitIssues(src);
    assert.deepEqual(
      issues.map((i) => [i.id, i.line]),
      [
        ['host-emit', 3],
        ['host-emit', 4],
      ],
    );
  });
});

test('only Octane browser controls warn about native appearance on native targets', () => {
  const source = `import { Picker as Choose, Slider as Range } from '@bake-native/octane/ui';
import { Slider } from '@bake-native/octane';
const controls = <>
  <Choose appearance="native" />
  <Range appearance={'native'} />
  <Slider appearance="native" />
  <slider appearance="native" />
  <Choose appearance="menu" /><Choose appearance="wheel" /><Choose />
  <slider /><Range appearance={mode} />
</>;`;
  assert.deepEqual(uiIssues(source, UI_SCOPE, 'web', true), []);
  for (const target of ['ios', 'android', 'mac', 'windows']) {
    const warnings = uiIssues(source, UI_SCOPE, target, true);
    const locations = [...source.matchAll(/appearance=(?:"native"|\{'native'\})/g)].map((m) => m.index);
    assert.deepEqual(warnings.map((w) => w.index), locations);
    for (const [index, warning] of warnings.entries()) {
      assert.equal(warning.severity, 'warning');
      assert.ok(warning.message.includes(index === 0 ? 'Picker' : 'Slider'));
      assert.match(warning.message, /appearance="native".*web.*remove/i);
    }
    const local = `import { Picker, Slider } from './controls';
      const c = <Picker appearance='native'><Slider appearance='native'/></Picker>;`;
    assert.deepEqual(uiIssues(local, UI_SCOPE, target, true), []);
    const shadowed = `import { Slider as Range } from '@bake-native/octane';
      function demo(Range) { return <Range appearance="native" />; }`;
    assert.deepEqual(uiIssues(shadowed, UI_SCOPE, target, true), []);
  }
});

test('an import in a string cannot turn a different binding into an Octane control', () => {
  for (const actual of ["import { Picker } from './local';", "import { Button as Picker } from '@bake-native/octane/ui';"]) {
    const code = `${actual}
      const example = "import { Picker } from '@bake-native/octane/ui';";
      const p = <Picker appearance="native" />;`;
    assert.deepEqual(uiIssues(code, UI_SCOPE, 'ios', true).filter((issue) => issue.severity === 'warning'), []);
  }
});

test('parentheses and static templates preserve a web-only appearance, interpolations do not', () => {
  const code = [
    "import { Picker } from '@bake-native/octane/ui';",
    "import * as UI from '@bake-native/octane/ui';",
    'const a = <Picker appearance={("native")} />;',
    'const b = <UI.Picker appearance={`native`} />;',
    'const c = <slider appearance={`nati${suffix}`} />;',
  ].join('\n');
  for (const target of ['ios', 'android', 'mac', 'windows', 'web']) {
    const issues = uiIssues(code, UI_SCOPE, target, true);
    assert.deepEqual(
      issues.map((i) => [i.severity, code.slice(0, i.index).split('\n').length]),
      target === 'web' ? [] : [['warning', 3], ['warning', 4]],
    );
  }
});

test('example imports inside strings never rename or replace a Picker binding', () => {
  for (const local of ['Picker', 'Choose']) {
    const specifier = local === 'Picker' ? 'Picker' : 'Picker as Choose';
    const source = [
      `import { ${specifier} } from '@bake-native/octane/ui';`,
      `const demo = "import { Slider as ${local} } from '@bake-native/octane/ui';";`,
      `const other = "import { Slider as ${local} } from '@bake-native/octane';";`,
      `const unknown = "import { Missing } from '@bake-native/octane/ui';";`,
      `const p = <${local} appearance="native" />;`,
    ].join('\n');
    for (const target of ['ios', 'android', 'mac', 'windows']) {
      const issues = uiIssues(source, UI_SCOPE, target, true);
      assert.deepEqual(issues.map((i) => [i.severity, i.index]), [['warning', source.indexOf('appearance')]]);
      assert.match(issues[0].message, /<Picker>/);
    }
    assert.deepEqual(uiIssues(source, UI_SCOPE, 'web', true), []);
  }
});

test('a namespace named slider is distinct from the bare slider tag', () => {
  const source = `import * as slider from '@bake-native/octane/ui';
    const wheel = <slider.Picker appearance="wheel" />;
    const browser = <slider.Picker appearance="native" />;
    function demo(slider) { return <slider.Picker appearance="native" />; }
    const invalid = <slider appearance="wheel" />;`;
  for (const target of ['ios', 'android', 'mac', 'windows', 'web']) {
    const issues = uiIssues(source, UI_SCOPE, target, true);
    const invalid = source.lastIndexOf('appearance');
    const warning = source.indexOf('appearance="native"');
    assert.deepEqual(
      issues.map((issue) => [issue.id, issue.index]),
      target === 'web' ? [['ui-prop-value', invalid]] : [['ui-web-appearance', warning], ['ui-prop-value', invalid]],
    );
    if (target !== 'web') assert.match(issues[0].message, /<Picker>/);
    const local = source.replace('@bake-native/octane/ui', './local');
    assert.deepEqual(
      uiIssues(local, UI_SCOPE, target, true).map((issue) => [issue.id, issue.index]),
      [['ui-prop-value', local.lastIndexOf('appearance')]],
    );
  }
});
