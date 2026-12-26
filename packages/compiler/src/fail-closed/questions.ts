// What counts as a question whether a global exists, and what proves that it does. Reading a missing property of
// `globalThis` gives `undefined` (ECMAScript OrdinaryGet), so a read is safe where the code only asks.
import { walkAst } from './ast-utils.ts';
import { conditionGuards, isNullishNode, staticPropName, unwrapExpr } from './guards.ts';
import { SUPPORT } from './support.ts';

/** A platform has the first when it has the second. One direction only: setImmediate returns what clearImmediate takes. */
export const PROVED_BY: Record<string, string | undefined> = Object.assign(Object.create(null), {
  clearImmediate: 'setImmediate',
});

/** Whether features that exist prove `name`: whoever has `name.member` has `name`. */
export function proves(features: ReadonlySet<string>, name: string): boolean {
  if (features.has(name)) return true;
  for (const path of features) if (path.startsWith(`${name}.`)) return true;
  return false;
}

/** Whether the place of a value only asks for it, writes it, or does nothing when it is missing. */
export function asksIfItExists(parent: any, key: string | null, inTest: boolean): boolean {
  switch (parent?.type) {
    case 'LogicalExpression':
      return key === 'left' || inTest;
    case 'ConditionalExpression':
    case 'IfStatement':
    case 'WhileStatement':
      return key === 'test';
    case 'UnaryExpression':
      return parent.operator === '!' || parent.operator === 'typeof' || parent.operator === 'delete';
    case 'BinaryExpression':
      return /^[!=]==?$/.test(parent.operator);
    case 'MemberExpression':
      return parent.optional && key === 'object';
    case 'CallExpression':
      return key === 'callee'
        ? parent.optional
        : parent.callee.type === 'Identifier' && parent.callee.name === 'Boolean';
    case 'AssignmentExpression':
      return key === 'left';
    case 'UpdateExpression':
      return true;
  }
  return false;
}

/** Whether code throws on the spot when the value here is `undefined`, instead of handing it on. */
export function throwsWhenMissing(parent: any, key: string | null): boolean {
  if (parent?.type === 'MemberExpression') return key === 'object';
  return (parent?.type === 'CallExpression' || parent?.type === 'NewExpression') && key === 'callee';
}

/** Whether a `catch` turns every error into the same answer: it neither uses the error nor throws. */
export function answersWithoutError(handler: any): boolean {
  if (handler.param && handler.param.type !== 'Identifier') return false;
  let ok = true;
  walkAst(handler.body, (n, parent) => {
    if (n.type === 'ThrowStatement') ok = false;
    if (n.type !== 'Identifier' || n.name !== handler.param?.name) return;
    const isName = !parent?.computed && (parent?.type === 'MemberExpression' ? parent.property : parent?.key) === n;
    if (!isName || parent.shorthand) ok = false;
  });
  return ok;
}

type IsGlobal = (node: any) => boolean;
type Resolve = (id: any) => any;
const NONE: ReadonlySet<string> = new Set();
const both = (a: ReadonlySet<string>, b: ReadonlySet<string>) => new Set([...a, ...b]);
const common = (a: ReadonlySet<string>, b: ReadonlySet<string>) => new Set([...a].filter((x) => b.has(x)));

function setByExpression(expr: any, isGlobal: IsGlobal, resolve: Resolve): ReadonlySet<string> {
  const n = unwrapExpr(expr);
  if (n?.type === 'AssignmentExpression') {
    const inner = setByExpression(n.right, isGlobal, resolve);
    if (!/^(?:=|\?\?=|\|\|=)$/.test(n.operator) || n.left.type !== 'MemberExpression') return inner;
    if (!isGlobal(n.left.object) || isNullishNode(n.right)) return inner;
    const name = staticPropName(n.left.property, n.left.computed);
    // A platform name that the app fills in does not behave as the platform's: `document ??= {}`.
    return name && !SUPPORT.globals.unsupported[name] ? both(inner, new Set([name])) : inner;
  }
  if (n?.type === 'LogicalExpression') {
    const right = setByExpression(n.right, isGlobal, resolve);
    if (!right.size || n.operator === '??') return NONE;
    const left = conditionGuards(n.left, isGlobal, resolve);
    return common(right, n.operator === '||' ? left.whenTrue : left.whenFalse);
  }
  if (n?.type === 'SequenceExpression')
    return n.expressions.reduce(
      (all: ReadonlySet<string>, e: any) => both(all, setByExpression(e, isGlobal, resolve)),
      NONE,
    );
  return NONE;
}

/** The library's own globals (`globalThis.__registry ??= {}`) that exist after a statement, whichever way it went. */
export function alwaysSets(stmt: any, isGlobal: IsGlobal, resolve: Resolve): ReadonlySet<string> {
  switch (stmt?.type) {
    case 'ExpressionStatement':
      return setByExpression(stmt.expression, isGlobal, resolve);
    case 'BlockStatement':
      return stmt.body.reduce((all: ReadonlySet<string>, s: any) => both(all, alwaysSets(s, isGlobal, resolve)), NONE);
    case 'IfStatement': {
      const then = alwaysSets(stmt.consequent, isGlobal, resolve);
      const other = alwaysSets(stmt.alternate, isGlobal, resolve);
      if (!then.size && !other.size) return NONE;
      const test = conditionGuards(stmt.test, isGlobal, resolve);
      return common(both(then, test.whenTrue), both(other, test.whenFalse));
    }
  }
  return NONE;
}
