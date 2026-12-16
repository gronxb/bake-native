import { parseAst } from 'vite';
import { describe, expect, it } from 'vitest';
import { alwaysExits, conditionGuards, staticPropName } from '../src/fail-closed/guards.ts';

const exprOf = (code: string): any => (parseAst(`(${code});`).body[0] as any).expression;
const stmtOf = (code: string): any => (parseAst(`function f() { ${code} }`).body[0] as any).body.body[0];
const isGlobal = (n: any) => n?.type === 'Identifier' && n.name === 'globalThis';

describe('fail-closed/guards (isolated polarity and exit analysis)', () => {
  it('distinguishes positive and negative typeof guards', () => {
    const pos = conditionGuards(exprOf(`typeof window !== 'undefined'`), isGlobal);
    expect([...pos.whenTrue]).toEqual(['window']);
    expect([...pos.whenFalse]).toEqual([]);

    const neg = conditionGuards(exprOf(`typeof window === 'undefined'`), isGlobal);
    expect([...neg.whenTrue]).toEqual([]);
    expect([...neg.whenFalse]).toEqual(['window']);

    const fnGuard = conditionGuards(exprOf(`typeof performance.mark === 'function'`), isGlobal);
    expect([...fnGuard.whenTrue]).toEqual(['performance.mark']);
    expect([...fnGuard.whenFalse]).toEqual([]);
  });

  it('propagates negation, &&/|| polarity, in-operator, and chained optional member prefixes', () => {
    const inverted = conditionGuards(exprOf(`!(typeof crypto.subtle === 'undefined')`), isGlobal);
    expect([...inverted.whenTrue]).toEqual(['crypto.subtle']);

    const conj = conditionGuards(exprOf(`typeof window !== 'undefined' && 'mark' in performance`), isGlobal);
    expect([...conj.whenTrue].sort()).toEqual(['performance.mark', 'window']);

    const disj = conditionGuards(
      exprOf(`typeof window === 'undefined' || typeof performance.mark === 'undefined'`),
      isGlobal,
    );
    expect([...disj.whenTrue]).toEqual([]);
    expect([...disj.whenFalse].sort()).toEqual(['performance.mark', 'window']);

    const chain = conditionGuards(exprOf(`globalThis.window?.innerHeight`), isGlobal);
    expect([...chain.whenTrue].sort()).toEqual(['window', 'window.innerHeight']);

    const intlAliasInit = exprOf(`globalThis.Intl`);
    const aliased = conditionGuards(exprOf(`intl?.Segmenter`), isGlobal, (id) =>
      id?.name === 'intl' ? intlAliasInit : undefined,
    );
    expect([...aliased.whenTrue].sort()).toEqual(['Intl', 'Intl.Segmenter']);
  });

  it('detects unconditional control-flow exits and static property names', () => {
    expect(alwaysExits(stmtOf('return;'))).toBe(true);
    expect(alwaysExits(stmtOf('{ const x = 1; throw new Error(); }'))).toBe(true);
    expect(alwaysExits(stmtOf('if (a) return; else throw e;'))).toBe(true);
    expect(alwaysExits(stmtOf('if (a) return;'))).toBe(false);

    const obj = exprOf(`({ a: 1, 'b': 2, [\`c\`]: 3, [dyn]: 4 })`);
    expect(obj.properties.map((p: any) => staticPropName(p.key, p.computed))).toEqual(['a', 'b', 'c', undefined]);
  });
});
