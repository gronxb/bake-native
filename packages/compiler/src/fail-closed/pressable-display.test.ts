import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseSync } from '@tsrx/oxc/parser';
import { pressableStyleDisplayWarnings } from './pressable-display.ts';

function firstOpening(code: string) {
  const { program, errors } = parseSync('App.tsx', code);
  assert.deepEqual(errors, []);
  let found: any = null;
  const walk = (node: any) => {
    if (!node || typeof node !== 'object' || found) return;
    if (node.type === 'JSXOpeningElement') {
      found = node;
      return;
    }
    for (const v of Object.values(node)) {
      if (Array.isArray(v)) v.forEach(walk);
      else walk(v);
    }
  };
  walk(program);
  assert.ok(found, code);
  return found;
}

test('pressableStyleDisplayWarnings flags non-flex/non-grid static display values', () => {
  for (const [snippet, expected] of [
    [`<Pressable style={{ display: 'block' }} />`, 'block'],
    [`<Pressable style={{ display: 'inline-block' }} />`, 'inline-block'],
    [`<pressable style={{ display: 'flow-root' }} />`, 'flow-root'],
    [`<Pressable style={[base, { display: 'inline-block' }]} />`, 'inline-block'],
    [`<Pressable style={({ pressed }) => ({ display: pressed ? 'block' : 'flex' })} />`, 'block'],
    [`<pressable style="padding: 4px; display: inline-block; height: 48px" />`, 'inline-block'],
  ] as const) {
    const warnings = pressableStyleDisplayWarnings(firstOpening(snippet));
    assert.equal(warnings.length, 1, snippet);
    assert.equal(warnings[0].display, expected, snippet);
    assert.match(warnings[0].message, /display: flex \(or inline-flex\)/);
    assert.match(warnings[0].message, /alignItems/);
    assert.match(warnings[0].message, /justifyContent/);
  }
});

test('pressableStyleDisplayWarnings allows flex, inline-flex, grid, inline-grid, none, and contents', () => {
  for (const display of ['flex', 'inline-flex', 'grid', 'inline-grid', 'none', 'contents']) {
    assert.deepEqual(
      pressableStyleDisplayWarnings(firstOpening(`<Pressable style={{ display: '${display}' }} />`)),
      [],
    );
    assert.deepEqual(pressableStyleDisplayWarnings(firstOpening(`<pressable style="display: ${display}" />`)), []);
  }
  assert.deepEqual(pressableStyleDisplayWarnings(firstOpening(`<Pressable style={{ display: dynamicVar }} />`)), []);
});
