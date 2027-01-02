// What a fixture app must do besides naming its rules: where the error points to, and its advice.
import assert from 'node:assert/strict';
import type { FixtureResult } from './fixtures.ts';

type Check = (r: FixtureResult) => void;

/** The first error points at this line of the app (and column). */
const at =
  (line: number, column?: number): Check =>
  ({ errors: [e] }) =>
    assert.deepEqual(
      [e!.file, e!.line, ...(column ? [e!.column] : [])],
      ['src/App.tsrx', line, ...(column ? [column] : [])],
      JSON.stringify(e),
    );

/** A baked first screen refuses runtime values at the line that reads them, naming the value
 * (packages/core/src/first-screen.js, through the bundle's source map). */
const readsAtFirstRender =
  (line: number, value: string): Check =>
  (r) => {
    at(line)(r);
    assert.ok(r.errors[0]!.message.includes(`the first render reads ${value}`), r.errors[0]!.message);
  };

const refusedTag =
  (tag: string): Check =>
  ({ errors: [e] }) => {
    assert.equal(e!.id, 'element-' + tag);
    assert.ok(e!.message.includes('<' + tag + '>'));
    assert.equal(e!.file, 'src/App.tsrx');
  };

const linesOf = (r: FixtureResult) => r.errors.map((e) => `${e.file}:${e.line}`);
const headsOf = (r: FixtureResult) => r.errors.map((e) => `${e.file}:${e.line} ${e.message.split('\n')[0]}`);

/** `@bake-native/octane/ui/swift-ui` where SwiftUI does not run: one finding per rendered component. */
const swiftUiRefused =
  (target: string, lines: readonly number[]): Check =>
  (r) => {
    assert.deepEqual(
      linesOf(r),
      lines.map((line) => 'src/App.tsrx:' + line),
    );
    const [message] = r.errors[0]!.message.split(': ');
    assert.equal(message, '`<Host>` of `@bake-native/octane/ui/swift-ui` is not supported on ' + target);
    assert.match(r.errors[0]!.message, /Instead: the Universal components of `@bake-native\/octane\/ui`/);
  };

export const FIXTURE_CHECKS: Readonly<Record<string, Check>> = {
  'visual-viewport': (r) =>
    assert.match(
      r.errors[0]!.message,
      /useKeyboardFrame.*KeyboardController.*KeyboardAvoidingView.*KeyboardAwareScrollView/,
    ),
  'document-page-elements': (r) => {
    assert.equal(r.errors.length, 4);
    for (const err of r.errors) {
      assert.equal(err.id, 'global-document-member');
      assert.match(err.message, /<View>\/<view>.*Appearance/);
    }
  },
  'element-div': refusedTag('div'),
  'element-span': refusedTag('span'),
  'element-table': refusedTag('table'),
  'element-fieldset': refusedTag('fieldset'),
  'element-scroll-write': (r) => {
    assert.deepEqual(
      r.errors.map((e) => [e.file, e.line, /`\.(\w+)`/.exec(e.message)?.[1]]),
      [
        ['src/App.tsrx', 12, 'scrollTop'],
        ['src/App.tsrx', 13, 'scrollLeft'],
      ],
    );
    assert.match(r.errors[0]!.message, /set it with scrollTo on a <ScrollView> ref/);
  },
  // @bake-native/octane/ui findings point at the source line of the import / prop.
  'ui-prop': at(7),
  'ui-component': at(4),
  // @bake-native/octane/ui/swift-ui on macOS / Android / Windows: one finding per rendered component, at its line
  // (not dozens inside the library), naming the Universal way out.
  'ui-swift-ui-android': swiftUiRefused('android', [8, 9, 10]),
  'ui-swift-ui-mac': swiftUiRefused('mac', [7, 8, 9]),
  'ui-swift-ui-prop': at(8),
  'first-screen-empty': at(6),
  'first-screen-date': readsAtFirstRender(6, 'Date.now()'),
  'first-screen-random': readsAtFirstRender(5, 'Math.random()'),
  'first-screen-intl': readsAtFirstRender(6, 'Intl.NumberFormat'),
  'first-screen-props': readsAtFirstRender(6, 'host.props.name'),
  'first-screen-crypto': readsAtFirstRender(5, 'crypto.randomUUID()'),
  'first-screen-alert': readsAtFirstRender(5, 'alert()'),
  'first-screen-locale-compare': (r) => {
    readsAtFirstRender(6, 'String.prototype.localeCompare()')(r);
    assert.match(r.errors[0]!.message, /a code point comparison/);
  },
  // An Intl member Hermes does not have, on iOS too, names an alternative.
  'intl-unsupported': (r) => {
    at(5, 24)(r);
    assert.match(
      r.errors[0]!.message,
      /^`Intl\.PluralRules` is not supported on ios: .* Instead: choose the plural form/,
    );
  },
  // One bake reports every read, each at its line, with the components on the way to it.
  'first-screen-many': (r) => {
    assert.deepEqual(headsOf(r), [
      'src/App.tsrx:7 the first render reads host.props.name',
      'src/App.tsrx:12 the first render reads Math.random()',
      'src/App.tsrx:13 the first render reads Date.now()',
    ]);
    assert.match(
      r.errors[0]!.message,
      /\n    7 \|   const name = host\.props\.name \?\? 'there';\n +\| +\^+\n  in Greeting\n/,
    );
    assert.match(r.errors[1]!.message, /\n  in App\n/);
  },
  // Root props without a default: a destructured key at its line, a key read whole at the read.
  'first-screen-prop-default': (r) => {
    assert.deepEqual(linesOf(r), ['src/App.tsrx:5']);
    assert.match(r.errors[0]!.message, /^the root component's prop name has no default/);
    assert.match(r.errors[0]!.message, /export function App\(\{ name = … \}\)/);
  },
  'first-screen-prop-read': (r) => assert.deepEqual(headsOf(r), ['src/App.tsrx:6 the first render reads props.name']),
  // Static findings point at the fixture's own lines (not the bundle).
  'element-iframe': at(4),
  'global-document': at(4),
  // No Android SDK level opts into CSS filter support.
  'effects-android-min-sdk-29': (r) => {
    assert.equal(r.ok, false);
    assert.deepEqual(r.ids, ['css-filter-function']);
  },
  // An old system module subpath points at the app's import of it; a module without an
  // implementation for the target points at the live call.
  'subpath-clipboard': at(5),
  'module-haptics': at(7),
};
