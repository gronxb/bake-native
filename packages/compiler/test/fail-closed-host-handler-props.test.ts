import assert from 'node:assert/strict';
import { parseAst } from 'vite';
import { test } from 'vitest';
import { markupIssues } from '../src/fail-closed/markup.ts';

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
