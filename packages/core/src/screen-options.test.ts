import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'vitest';
import { booleanOption, firstScreenOption } from './screen-options.js';
import { __resetScreenForTests, group, normalizeScreensConfig, registerScreen, route } from './screen.js';

const Screen = () => null;
const registered = () => (globalThis as any).__bnRegisteredScreens;

describe('screen options', () => {
  afterEach(() => __resetScreenForTests());

  test('a boolean option rejects every other value', () => {
    assert.equal(booleanOption(false, 'x'), false);
    for (const value of [undefined, null, 0, 'true'])
      assert.throws(() => booleanOption(value, 'x'), /x must be a boolean/);
  });

  test("firstScreen is 'empty' or left out", () => {
    assert.equal(firstScreenOption(undefined, 'x'), undefined);
    assert.equal(firstScreenOption('empty', 'x'), 'empty');
    for (const value of [null, true, false, 'none'])
      assert.throws(() => firstScreenOption(value, 'x'), /x: firstScreen must be 'empty' or left out/);
  });

  test('routes, routes of a group and registered screens name the screens that are empty on purpose', () => {
    normalizeScreensConfig([
      route('/home', { component: Screen }),
      route('/camera', { component: Screen, firstScreen: 'empty' }).default(),
      group('auth', [route('/scan', { component: Screen, firstScreen: 'empty' })]),
    ]);
    assert.deepEqual(registered().empty, ['/camera', '/scan']);
    __resetScreenForTests();

    registerScreen('main', { component: Screen });
    assert.equal('empty' in registered(), false);
    registerScreen('camera', { component: Screen, firstScreen: 'empty' });
    assert.deepEqual(registered().empty, ['camera']);
  });

  test('a wrong value fails where the screen is declared', () => {
    const wrong: any = { component: Screen, firstScreen: true };
    assert.throws(() => route('/a', wrong), /route\("\/a"\): firstScreen must be/);
    assert.throws(() => registerScreen('a', wrong), /registerScreen\("a"\): firstScreen must be/);
  });
});
