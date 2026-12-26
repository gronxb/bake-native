// Globals that are read from a value that may be the global object: `getGlobal().fetch`. They only decide what a
// bundle includes. They are never a build error, as nobody can tell here which object the value is.
import { FUNCTION_TYPES, lit, VISITOR_KEYS } from './ast-utils.ts';
import { staticPropName, unwrapExpr } from './guards.ts';
import type { FreeReference } from './scope.ts';
import { singleWrites, type SingleWrites } from './single-writes.ts';

/** A member read by name, with the expression it is read from. */
export interface MemberRead {
  name: string;
  /** The property. */
  node: any;
  object: any;
}

/** Collects the reads of the names `wanted`: call it with every node of a program. */
export function collectMemberRead(node: any, parent: any, wanted: (name: string) => boolean, out: MemberRead[]): void {
  const add = (key: any, computed: boolean, object: any): void => {
    const name = staticPropName(key, computed);
    if (name !== undefined && wanted(name)) out.push({ name, node: key, object });
  };
  if (node.type === 'MemberExpression') {
    const written = parent?.type === 'AssignmentExpression' && parent.operator === '=' && parent.left === node;
    if (!written) add(node.property, node.computed, node.object);
    return;
  }
  const [pattern, object] =
    node.type === 'VariableDeclarator'
      ? [node.id, node.init]
      : node.type === 'AssignmentExpression'
        ? [node.left, node.right]
        : [];
  if (pattern?.type === 'ObjectPattern' && object)
    for (const p of pattern.properties) if (p.type !== 'RestElement') add(p.key, p.computed, object);
}

/**
 * Those of `reads` whose object may be the global object. On native targets `window` never exists, and `self` exists only in
 * workers, which do not come here, and in an app with a `canvas`.
 */
export function readsOfGlobalObject(program: any, reads: MemberRead[], canvas: boolean): FreeReference[] {
  if (!reads.length) return [];
  const mayBeGlobal = globalObjectTest(singleWrites(program), canvas);
  return reads
    .filter((read) => mayBeGlobal(read.object))
    .map(({ name, node }) => ({ name, node, member: true, guarded: false }));
}

function globalObjectTest({ names, writes, passed }: SingleWrites, canvas: boolean): (expr: any) => boolean {
  const scopeAt = scopeLookup([...names.keys()]);
  const answers = new Map<any, boolean>();

  /** What the variable holds that `id` reads; `undefined` for one that nobody declares. */
  const held = (id: any): any => {
    for (let scope = scopeAt(id.start); scope; scope = scope.outer)
      if (names.get(scope.owner)!.has(id.name))
        return writes.get(scope.owner)?.get(id.name) ?? passed.get(scope.owner)?.get(id.name) ?? null;
    return undefined;
  };
  const returnsGlobal = (callee: any): boolean => {
    let fn = unwrapExpr(callee);
    if (isFunctionText(fn)) return held(fn.callee) === undefined;
    for (let i = 0; i < 4 && fn?.type === 'Identifier'; i++) fn = unwrapExpr(held(fn));
    return FUNCTION_TYPES.has(fn?.type) && returnedValues(fn).some(test);
  };
  const find = (n: any): boolean => {
    switch (n.type) {
      case 'Identifier': {
        const value = held(n);
        if (value === undefined) return n.name === 'globalThis' || (canvas && n.name === 'self');
        return value !== null && test(value);
      }
      case 'ConditionalExpression':
        return test(n.consequent) || test(n.alternate);
      case 'LogicalExpression':
        return test(n.left) || test(n.right);
      case 'SequenceExpression':
        return test(n.expressions.at(-1));
      case 'CallExpression':
        return returnsGlobal(n.callee);
    }
    return false;
  };
  function test(expr: any): boolean {
    const n = unwrapExpr(expr);
    if (!n) return false;
    const known = answers.get(n);
    if (known !== undefined) return known;
    answers.set(n, false); // a value that depends on itself
    const answer = find(n);
    answers.set(n, answer);
    return answer;
  }
  return test;
}

/** `Function('return this')`, also with `new`. */
function isFunctionText(n: any): boolean {
  return (
    (n?.type === 'CallExpression' || n?.type === 'NewExpression') &&
    n.callee.type === 'Identifier' &&
    n.callee.name === 'Function' &&
    n.arguments.length === 1 &&
    /^\s*return\s+this\s*;?\s*$/.test(lit(n.arguments[0]) ?? '')
  );
}

/** The expressions a function returns, without those of the functions inside it. */
function returnedValues(fn: any): any[] {
  if (fn.body.type !== 'BlockStatement') return [fn.body];
  const out: any[] = [];
  const visit = (node: any): void => {
    if (node.type === 'ReturnStatement') out.push(node.argument);
    // Only statements hold a `return`.
    if (!/Statement$|^SwitchCase$|^CatchClause$/.test(node.type)) return;
    for (const key of VISITOR_KEYS[node.type] ?? []) for (const child of [node[key]].flat()) if (child) visit(child);
  };
  visit(fn.body);
  return out;
}

interface ScopeRange {
  owner: any;
  outer: ScopeRange | undefined;
}

/** The innermost scope at a position. `owners`: the nodes that open one, each before those inside it. */
function scopeLookup(owners: any[]): (position: number) => ScopeRange | undefined {
  const ranges: ScopeRange[] = [];
  for (const owner of owners) {
    let outer = ranges.at(-1);
    while (outer && outer.owner.end <= owner.start) outer = outer.outer;
    ranges.push({ owner, outer });
  }
  return (position) => {
    let low = 0;
    let high = ranges.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (ranges[middle].owner.start <= position) low = middle + 1;
      else high = middle;
    }
    let scope: ScopeRange | undefined = ranges[low - 1];
    while (scope && scope.owner.end <= position) scope = scope.outer;
    return scope;
  };
}
