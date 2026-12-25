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
    assert.deepEqual(check('style={{ width: "100%" }} class="custom" className="alt"', 'web'), []);
    assert.deepEqual(check('style={{ width: "100%" }} class="custom" className="alt"', 'windows'), []);
    assert.deepEqual(check('style={{ width: 240 }}', 'ios'), []);
    assert.deepEqual(
      check('accessibilityHint="Volume"').map((i) => i.id),
      ['ui-prop'],
    );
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
