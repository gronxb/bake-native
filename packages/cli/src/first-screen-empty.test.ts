import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { type FirstScreen, firstScreenFindings, parseShown } from './first-screen-empty.ts';

const screen = (over: Partial<FirstScreen> = {}): FirstScreen => ({
  name: 'profile',
  at: { file: 'src/App.tsx', line: 4, column: 1 },
  empty: false,
  ownView: false,
  ...over,
});
const find = (over: Partial<FirstScreen>, light: boolean, dark: boolean) =>
  firstScreenFindings([screen(over)], [{ light, dark }], { size: [800, 600], guide: 'GUIDE.' });

describe('firstScreenFindings', () => {
  test('names the screen, its place and only the color schemes in which it is empty', () => {
    const [dark, ...rest] = find({}, true, false);
    assert.deepEqual(rest, []);
    assert.deepEqual([dark.id, dark.file, dark.line, dark.column], ['first-screen-empty', 'src/App.tsx', 4, 1]);
    assert.match(dark.message, /^screen "profile": no visible first frame at 800×600 in dark mode\.\nGUIDE\./);
    assert.match(find({}, false, true)[0].message, / in light mode\./);
    assert.match(find({}, false, false)[0].message, / in light and dark mode\./);
    assert.deepEqual(find({}, true, true), []);
  });

  test('says what to do while data loads and how to mark a screen that is empty on purpose', () => {
    const { message } = find({}, false, false)[0];
    assert.match(message, /comes from data, render a loading text or skeleton/);
    assert.match(message, /set firstScreen: 'empty' on it/);
    assert.doesNotMatch(message, /App-owned native views/);
    assert.match(find({ ownView: true }, false, false)[0].message, /App-owned native views attach after adoption/);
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
    const shown = [true, false, false].map((v) => ({ light: v, dark: v }));
    const names = firstScreenFindings(screens, shown, { size: [1, 1] }).map((f) => f.message.split(':')[0]);
    assert.deepEqual(names, ['screen "b"', 'screen "c"']);
  });
});

describe('parseShown', () => {
  const answer = (...entries: unknown[]) => JSON.stringify(entries);
  test('reads one answer per screen', () => {
    assert.deepEqual(parseShown(answer({ name: '', light: true, dark: false }), ['']), [{ light: true, dark: false }]);
  });

  test('an answer that leaves something out stops the build instead of passing the screen', () => {
    for (const output of [
      '',
      'null',
      '[]',
      '{}',
      answer({ name: 'a', light: true, dark: true }),
      answer({ name: 'a', light: true, dark: true }, { name: 'b', light: true }),
      answer({ name: 'b', light: true, dark: true }, { name: 'a', light: true, dark: true }),
    ])
      assert.throws(() => parseShown(output, ['a', 'b']), /gave no answer for screen "[ab]"/, output);
    assert.throws(() => parseShown('[]', ['']), /gave no answer for the first screen/);
  });
});
