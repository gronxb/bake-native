import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  type FirstScreen,
  type Later,
  emptyOn,
  firstScreenFindings,
  oldToolMessage,
  parseShown,
} from './first-screen-empty.ts';

const screen = (over: Partial<FirstScreen> = {}): FirstScreen => ({
  name: 'profile',
  at: { file: 'src/App.tsx', line: 4, column: 1 },
  empty: false,
  ...over,
});
const scheme = (visible: boolean, later: Later[] = []) => ({ visible, later });
const find = (over: Partial<FirstScreen>, light: boolean, dark: boolean, later: Later[] = []) =>
  firstScreenFindings([screen(over)], [{ light: scheme(light, later), dark: scheme(dark, later) }], {
    size: [800, 600],
    guide: 'GUIDE.',
  });

describe('firstScreenFindings', () => {
  test('names the screen, its place and only the color schemes in which it is empty', () => {
    const [dark, ...rest] = find({}, true, false);
    assert.deepEqual(rest, []);
    assert.deepEqual([dark.id, dark.file, dark.line, dark.column], ['first-screen-empty', 'src/App.tsx', 4, 1]);
    assert.match(dark.message, /^screen "profile": no visible first frame at 800×600 in dark mode\.\n- GUIDE\./);
    assert.match(find({}, false, true)[0].message, / in light mode\./);
    assert.match(find({}, false, false)[0].message, / in light and dark mode\./);
    assert.deepEqual(find({}, true, true), []);
  });

  test('says what to do while data loads and how to mark a screen that is empty on purpose', () => {
    const { message } = find({}, false, false)[0];
    assert.match(message, /comes from data, render a loading text or skeleton/);
    assert.match(message, /blank start is intended, set firstScreen: 'empty'/);
    assert.doesNotMatch(message, /App-owned native views|background color/);
  });

  test('names what is there but comes later, then the ways out in order', () => {
    const image = find({}, false, false, ['image'])[0].message;
    assert.match(image, / in light and dark mode: only an image, which is decoded after the first frame\.\n/);
    const ways = image.split('\n').slice(1);
    assert.equal(ways.length, 3);
    for (const [i, way] of [/^- Give it.* a background color/, /^- GUIDE\./, /^- .*firstScreen: 'empty'/].entries())
      assert.match(ways[i], way);
    for (const later of ['nativeView', 'webView'] as const)
      assert.match(find({}, false, false, [later])[0].message, /App-owned native views attach after adoption/);
    assert.match(
      find({}, false, false, ['image', 'nativeView'])[0].message,
      /: only an image, which .*, and a native view of the app's own, which attaches after the first frame\.\n/,
    );
    assert.doesNotMatch(find({}, false, false, ['svgText'])[0].message, /background color/);
  });

  test('a color scheme that shows something adds no cause', () => {
    const shown = { light: scheme(true, ['image']), dark: scheme(false, ['webView']) };
    const [{ message }] = firstScreenFindings([screen()], [shown], { size: [1, 1] });
    assert.match(message, / in dark mode: only a WebView, which attaches after the first frame\.\n/);
  });

  test('the app without named screens has no name, and the notFound screen has no setting', () => {
    assert.match(find({ name: '' }, false, false)[0].message, /^no visible first frame/);
    const notFound = find({ name: '__notFound' }, false, false)[0].message;
    assert.match(notFound, /^notFound screen: no visible/);
    assert.doesNotMatch(notFound, /firstScreen/);
  });

  test("firstScreen: 'empty' accepts an empty screen and rejects one that always shows something", () => {
    assert.deepEqual(find({ empty: true }, false, false), []);
    assert.deepEqual(find({ empty: true }, true, false), [], 'empty in one color scheme');
    assert.match(find({ empty: true }, true, true)[0].message, /shows something at 800×600\. Remove the setting\./);
  });

  test('every empty screen is reported', () => {
    const screens = [screen({ name: 'a' }), screen({ name: 'b' }), screen({ name: 'c' })];
    const shown = [true, false, false].map((v) => ({ light: scheme(v), dark: scheme(v) }));
    const names = firstScreenFindings(screens, shown, { size: [1, 1] }).map((f) => f.message.split(':')[0]);
    assert.deepEqual(names, ['screen "b"', 'screen "c"']);
  });
});

test('a setting for one platform holds only there', () => {
  assert.deepEqual(
    ['ios', 'android'].map((target) =>
      [undefined, 'empty' as const, { android: 'empty' as const }].map((s) => emptyOn(s, target)),
    ),
    [
      [false, true, false],
      [false, true, true],
    ],
  );
});

test('a tool from another release is named, with the way to the right one', () => {
  assert.match(
    oldToolMessage('/x/bake-css-lint'),
    /^\/x\/bake-css-lint is from another release .* Install bake-native again.* source checkout, build the tool again/,
  );
  assert.match(oldToolMessage('/x/bake-css-lint', '/x/bake-css-lint'), /unset the variable/);
});

describe('parseShown', () => {
  const answer = (...entries: unknown[]) => JSON.stringify(entries);
  const yes = scheme(true);
  test('reads one answer per screen', () => {
    const shown = { light: yes, dark: scheme(false, ['image']) };
    assert.deepEqual(parseShown(answer({ name: '', ...shown }), ['']), [shown]);
  });

  test('an answer that leaves something out stops the build instead of passing the screen', () => {
    for (const output of [
      '',
      'null',
      '[]',
      '{}',
      answer({ name: 'a', light: yes, dark: yes }),
      answer({ name: 'a', light: yes, dark: yes }, { name: 'b', light: yes }),
      answer({ name: 'a', light: yes, dark: yes }, { name: 'b', light: yes, dark: true }),
      answer({ name: 'a', light: yes, dark: yes }, { name: 'b', light: yes, dark: { visible: true, later: ['new'] } }),
      answer({ name: 'b', light: yes, dark: yes }, { name: 'a', light: yes, dark: yes }),
    ])
      assert.throws(() => parseShown(output, ['a', 'b']), /gave no answer for screen "[ab]"/, output);
    assert.throws(() => parseShown('[]', ['']), /gave no answer for the first screen/);
  });
});
