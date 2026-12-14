import assert from 'node:assert/strict';
import { parseAst } from 'vite';
import { describe, test } from 'vitest';
import { componentDeclarations, deadBranches, liveReferences } from '../src/fail-closed/dead-branches.ts';
import { freeReferences, patternNames } from '../src/fail-closed/scope.ts';

describe('fail-closed/scope and dead-branches', () => {
  test('extracts binding names from nested destructuring patterns', () => {
    const ast = parseAst('function f({ a, b: [c, ...d], e = 1 }, ...rest) {}');
    const fn = ast.body[0] as any;
    const names = fn.params.flatMap((p: any) => patternNames(p));
    assert.deepEqual(names, ['a', 'c', 'd', 'e', 'rest']);
  });

  test('tracks free references, shadowing, typeof guards, and globalThis reads', () => {
    const ast = parseAst(`
      const local = 1;
      function fn(param) {
        var hoisted = 2;
        if (typeof MaybeGlobal !== 'undefined') { MaybeGlobal(); }
        const report = globalThis.reportError;
        if (typeof report === 'function') report();
        return [local, param, hoisted, MissingGlobal, globalThis.DirectGlobal];
      }
    `);
    const refs = freeReferences(ast);
    const unguarded = refs.filter((r) => !r.guarded).map((r) => `${r.member ? 'member:' : ''}${r.name}`);
    assert.ok(unguarded.includes('MissingGlobal'));
    assert.ok(unguarded.includes('member:DirectGlobal'));
    assert.ok(!unguarded.includes('local'));
    assert.ok(!unguarded.includes('param'));
    assert.ok(!unguarded.includes('hoisted'));
    assert.ok(!unguarded.includes('MaybeGlobal'));
    assert.ok(!unguarded.includes('member:reportError'));
  });

  test('handles RestElement, AssignmentPattern defaults, in-operator guards, try/catch, and for-let scoping', () => {
    const ast = parseAst(`
      function f(a = DefaultFreeGlobal, ...rest) {
        try {
          for (let i = 0; i < rest.length; i++) {
            if ('OptFeature' in globalThis) { globalThis.OptFeature(i, a); }
          }
        } catch (err) {
          console.log(err);
        }
      }
    `);
    const refs = freeReferences(ast);
    const unguarded = refs.filter((r) => !r.guarded).map((r) => `${r.member ? 'member:' : ''}${r.name}`);
    assert.ok(unguarded.includes('DefaultFreeGlobal'));
    assert.ok(!unguarded.includes('rest'));
    assert.ok(!unguarded.includes('i'));
    assert.ok(!unguarded.includes('err'));
    assert.ok(!unguarded.includes('member:OptFeature'));
  });

  test('identifies dead universalIf branches and live component references', () => {
    const ast = parseAst(`
      const IS_WEB = false;
      const MyComp = defineUniversalComponent('native', () => null);
      const DeadComp = defineUniversalComponent('native', () => null);
      universalIf(IS_WEB, () => DeadComp(), () => MyComp());
    `);
    const dead = deadBranches(ast);
    assert.equal(dead.size, 1);
    assert.deepEqual(
      componentDeclarations(ast).map((d) => d.name),
      ['MyComp', 'DeadComp'],
    );
    assert.deepEqual(
      liveReferences(ast, new Set(['MyComp', 'DeadComp'])).map((r) => r.name),
      ['MyComp'],
    );
  });
});
