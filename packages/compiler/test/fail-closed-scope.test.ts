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

  test('identifies the helpers of a dead web @if branch, and the ones only they reach', () => {
    const live = (condition: string) => {
      const program = parseAst(`
        function __then$1() { slot(View); ifBlock(s, 1, b, on(), __then$2, null); forBlock(s, 2, b, list, __item$3); }
        function __then$2() { slot(View); }
        function __else$4() { slot(Other); }
        const App = () => { ifBlock(s, 0, b, ${condition}, __then$1, __else$4, end); };
      `);
      return {
        view: liveReferences(program, new Set(['View'])).length,
        other: liveReferences(program, new Set(['Other'])).length,
      };
    };
    assert.deepEqual(live('false'), { view: 0, other: 1 });
    assert.deepEqual(live('true'), { view: 2, other: 0 });
    assert.deepEqual(live('visible()'), { view: 2, other: 1 });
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

  test('reads inside a component count only when something live reaches that component', () => {
    // Bundled modules keep a component that only a dead template branch renders (defineUniversalComponent
    // is pure, but the dead branch still names it): its reads are as dead as the branch.
    const ast = parseAst(`
      const APPLE = false;
      const Host = defineUniversalComponent('native', () => null);
      const Inner = defineUniversalComponent('native', () => universalComponent('native', Host, []));
      const AppleMenu = defineUniversalComponent('native', () => universalComponent('native', Inner, []));
      const Loop = defineUniversalComponent('native', () => universalComponent('native', Loop, [Host]));
      const Shown = defineUniversalComponent('native', () => universalComponent('native', Host, []));
      const App = defineUniversalComponent('native', () => [
        universalIf(APPLE, () => universalComponent('native', AppleMenu, [])),
        universalComponent('native', Shown, []),
      ]);
      exports.App = App;
    `);
    const live = (names: string[]) =>
      liveReferences(ast, new Set(names)).map(
        (r) => `${r.name}@${ast.body.findIndex((s: any) => s.start <= r.start && r.start < s.end)}`,
      );
    // Host is read live only in Shown (statement 5); AppleMenu and Inner hang off the dead branch, Loop only off itself.
    assert.deepEqual(live(['Host']), ['Host@5']);
    assert.deepEqual(live(['Inner', 'AppleMenu', 'Loop']), []);
    assert.deepEqual(live(['Shown', 'App']), ['Shown@6', 'App@7']);
  });

  test('guards chained logical feature probes and globalThis delete, while keeping value-position reads unguarded', () => {
    const ast = parseAst(`
      function check(allow, Local) {
        const g = globalThis;
        const ok = allow && g.__bnScreenParams && typeof g.__bnScreenParams === 'object' ? g.__bnScreenParams : null;
        if (globalThis.OffscreenCanvas === Local) delete globalThis.OffscreenCanvas;
        const leaked = allow && g.LeakedGlobal;
        const leakedArg = allow && fn(allow && g.LeakedInCall) ? 1 : 0;
        return [ok, leaked, leakedArg];
      }
    `);
    const refs = freeReferences(ast);
    const unguarded = refs.filter((r) => !r.guarded).map((r) => `${r.member ? 'member:' : ''}${r.name}`);
    assert.ok(!unguarded.includes('member:__bnScreenParams'));
    assert.ok(!unguarded.includes('member:OffscreenCanvas'));
    assert.ok(unguarded.includes('member:LeakedGlobal'));
    assert.ok(unguarded.includes('member:LeakedInCall'));
  });
});
