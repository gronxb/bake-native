import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  PRESSABLE_ALLOWED_DISPLAYS,
  checkWebPressableDisplay,
  pressableDisplayWarning,
  resetPressableDisplayWarningsForTests,
} from './pressable-display.js';

test('pressableDisplayWarning allows flex, inline-flex, grid, inline-grid, none, and contents', () => {
  for (const display of ['flex', 'inline-flex', 'grid', 'inline-grid', 'none', 'contents', ' FLEX ', 'Grid']) {
    assert.equal(pressableDisplayWarning(display), undefined, display);
  }
  assert.deepEqual([...PRESSABLE_ALLOWED_DISPLAYS], ['flex', 'inline-flex', 'grid', 'inline-grid', 'none', 'contents']);
  assert.equal(pressableDisplayWarning(undefined), undefined);
  assert.equal(pressableDisplayWarning(null), undefined);
  assert.equal(pressableDisplayWarning(''), undefined);
});

test('pressableDisplayWarning warns on block, inline-block, flow-root, list-item, and table', () => {
  for (const display of ['block', 'inline-block', 'flow-root', 'list-item', 'table']) {
    const message = pressableDisplayWarning(display);
    assert.ok(message, display);
    assert.match(message, new RegExp(`display: "${display}"`));
    assert.match(message, /display: flex \(or inline-flex\)/);
    assert.match(message, /alignItems/);
    assert.match(message, /justifyContent/);
  }
});

test('checkWebPressableDisplay warns once per class key and re-checks on new classes', () => {
  resetPressableDisplayWarningsForTests();
  const warnings: string[] = [];
  const reads: string[] = [];
  const makeEl = (display: string) => ({ __display: display });
  const getComputedStyle = (el: { __display: string }) => {
    reads.push(el.__display);
    return { display: el.__display };
  };
  const warn = (message: string) => warnings.push(message);

  // Allowed displays never warn.
  for (const display of ['flex', 'inline-flex', 'grid', 'inline-grid', 'none', 'contents']) {
    assert.equal(checkWebPressableDisplay(makeEl(display), 'btn-ok', { getComputedStyle, warn }), undefined);
  }
  assert.deepEqual(warnings, []);

  // Old Engine.tsrx inline-block classes each warn once; repeated mounts with the same class dedupe.
  assert.ok(checkWebPressableDisplay(makeEl('inline-block'), 'b', { getComputedStyle, warn }));
  assert.equal(checkWebPressableDisplay(makeEl('inline-block'), 'b', { getComputedStyle, warn }), undefined);
  assert.equal(checkWebPressableDisplay(makeEl('inline-block'), '  b  ', { getComputedStyle, warn }), undefined);
  assert.ok(checkWebPressableDisplay(makeEl('inline-block'), 'b left', { getComputedStyle, warn }));
  assert.ok(checkWebPressableDisplay(makeEl('inline-block'), 'b narrow', { getComputedStyle, warn }));
  assert.equal(warnings.length, 3);
  assert.match(warnings[0], /\(class: "b"\)$/);
  assert.match(warnings[1], /\(class: "b left"\)$/);
  assert.match(warnings[2], /\(class: "b narrow"\)$/);

  // A class that was previously flex (did not warn) can later switch to a new class that introduces block.
  assert.equal(checkWebPressableDisplay(makeEl('flex'), 'toggle', { getComputedStyle, warn }), undefined);
  assert.ok(checkWebPressableDisplay(makeEl('block'), 'toggle toggle-block', { getComputedStyle, warn }));
  assert.equal(warnings.length, 4);
  assert.match(warnings[3], /display: "block"/);
  assert.match(warnings[3], /\(class: "toggle toggle-block"\)$/);

  // Inline-only Pressables (empty classKey) dedupe per display value and omit the class suffix.
  assert.ok(checkWebPressableDisplay(makeEl('inline-block'), '', { getComputedStyle, warn }));
  assert.equal(checkWebPressableDisplay(makeEl('inline-block'), '', { getComputedStyle, warn }), undefined);
  assert.equal(warnings.length, 5);
  assert.doesNotMatch(warnings[4], /\(class:/);
  resetPressableDisplayWarningsForTests();
});
