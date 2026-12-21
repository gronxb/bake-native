import assert from 'node:assert/strict';
import { parseAst } from 'vite';
import { test } from 'vitest';
import { markupIssues } from '../src/fail-closed/markup.ts';
import { SUPPORT } from '../src/fail-closed/support.ts';

test('every native-supported handler also allows web', () => {
  const missing = Object.keys(SUPPORT.events.supported).filter((name) => {
    const { targets } = SUPPORT.events.supported[name];
    return targets && !targets.includes('web');
  });
  assert.deepEqual(missing, []);
});

test('web and native host plans reject unknown handlers alongside supported pointer events', () => {
  const ast = parseAst(`
    const plan = universalPlan('native', {kind:'host', type:'bake-container', bindings:[['onPointerDown', 0], ['onUnknown', 1]]});
    universalValue(plan, [down, unknown]);
  `);
  for (const target of ['web', 'ios', 'android', 'mac', 'windows']) {
    assert.deepEqual(
      markupIssues(ast, target).issues.map((i) => [i.id, i.subject]),
      [['event-unknown', 'onUnknown']],
      target,
    );
  }
});

test('host plan prop operations check only the final handler for each use', () => {
  const ast = parseAst(`
    const plan = universalPlan('native', {kind:'host', type:'bake-container', propsSlot: 0});
    const base = {onClick: e => e.target.matches('button')};
    universalValue(plan, [props([
      ['set','onClick', e => e.target.closest('div')],
      ['spread',null,{...base}],
    ])]);
    universalValue(plan, [props([
      ['spread',null,{onClick: e => e.currentTarget.ownerDocument.addEventListener('click', fn)}],
      ['set','onClick', () => null],
    ])]);
  `);
  assert.deepEqual(
    markupIssues(ast, 'ios').issues.map((i) => i.subject),
    ['matches'],
  );
});
