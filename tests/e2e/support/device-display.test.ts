import assert from 'node:assert/strict';
import { test } from 'vitest';
import { normalizeDisplay, readDisplayOverrides } from './device-display.ts';

/** `stuck`: a device that ignores the resets. */
function fakeDevice({ size = '', density = '', font = 'null', stuck = false } = {}) {
  const state = { size, density, font };
  const changes: string[] = [];
  const shell = (command: string) => {
    if (command === 'wm size') return `Physical size: 1080x2400\n${state.size && `Override size: ${state.size}\n`}`;
    if (command === 'wm density')
      return `Physical density: 420\n${state.density && `Override density: ${state.density}\n`}`;
    if (command === 'settings get system font_scale') return `${state.font}\n`;
    changes.push(command);
    if (stuck) return '';
    if (command === 'wm size reset') state.size = '';
    else if (command === 'wm density reset') state.density = '';
    else if (command === 'settings put system font_scale 1') state.font = '1';
    else assert.fail(command);
    return '';
  };
  return { shell, changes };
}

test('a device without overrides is left alone', () => {
  for (const font of ['null', '1.0', '1', '']) {
    const { shell, changes } = fakeDevice({ font });
    assert.equal(normalizeDisplay(shell), '');
    assert.deepEqual(changes, []);
  }
});

test('what a stopped run left behind is removed and named', () => {
  const { shell, changes } = fakeDevice({ size: '1640x2560', density: '320', font: '1.3' });
  assert.equal(normalizeDisplay(shell), 'size 1640x2560, density 320, font scale 1.3');
  assert.deepEqual(changes, ['wm size reset', 'wm density reset', 'settings put system font_scale 1']);
  assert.deepEqual(Object.values(readDisplayOverrides(shell)).filter(Boolean), []);
});

test('an override that stays, or a display that cannot be read, stops the run', () => {
  const { shell } = fakeDevice({ density: '320', stuck: true });
  assert.throws(() => normalizeDisplay(shell, () => {}), /stays: density 320/);
  assert.throws(() => normalizeDisplay(() => ''), /does not print the physical value/);
});
