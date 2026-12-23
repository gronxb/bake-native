// Code no native engine reaches, because the outcome of a `typeof` test is certain there: every engine
// has `globalThis`, and the bundler hands a CommonJS file its own `exports` and `module`. The wrappers
// of published packages read `self` only behind such a test (#700).
import { walkAst } from './ast-utils.ts';
import { alwaysExits, unwrapExpr } from './guards.ts';

type Scopes = WeakMap<any, Set<string> | undefined>;

/** The bundler's wrapper of a CommonJS file: `__commonJSMin((exports, module) => { … })`. */
function isCommonJsWrapper(call: any): boolean {
  const callee = unwrapExpr(call.callee);
  const name = callee?.type === 'MemberExpression' ? callee.property?.name : callee?.name;
  return /^__commonJS(?:Min)?(?:\$\d+)?$/.test(name ?? '');
}

/**
 * The branches of `program` that never run, as nodes. `scopes`: the scope each identifier is declared
 * in, from freeReferences; a name without one is a global.
 */
export function unreachableBranches(program: any, scopes: Scopes): Set<any> {
  /** The names a CommonJS file gets from the bundler, by scope, unless it assigns them. */
  const given = new Map<Set<string>, Set<string>>();
  const tests: { node: any; parent: any }[] = [];
  const assigned: any[] = [];
  walkAst(program, (node, parent) => {
    if (node.type === 'CallExpression' && isCommonJsWrapper(node)) {
      const params = node.arguments[0]?.params ?? [];
      for (const [i, name] of ['exports', 'module'].entries()) {
        const scope = params[i]?.name === name && scopes.get(params[i]);
        if (scope) given.set(scope, (given.get(scope) ?? new Set()).add(name));
      }
    } else if (/^(?:AssignmentExpression|ForInStatement|ForOfStatement)$/.test(node.type)) {
      if (node.left.type !== 'MemberExpression')
        walkAst(node.left, (n) => void (n.type === 'Identifier' && assigned.push(n)));
    } else if (/^(?:IfStatement|ConditionalExpression|LogicalExpression)$/.test(node.type))
      tests.push({ node, parent });
  });
  for (const id of assigned) given.get(scopes.get(id)!)?.delete(id.name);

  const isObject = (node: any): boolean => {
    const n = unwrapExpr(node);
    if (n?.type !== 'Identifier') return false;
    const scope = scopes.get(n);
    return scope ? !!given.get(scope)?.has(n.name) : n.name === 'globalThis';
  };
  /** Whether a test always passes or always fails; undefined when that is not known. */
  const outcome = (node: any): boolean | undefined => {
    const n = unwrapExpr(node);
    if (n?.type === 'UnaryExpression' && n.operator === '!') {
      const v = outcome(n.argument);
      return v === undefined ? undefined : !v;
    }
    if (n?.type === 'LogicalExpression' && n.operator !== '??') {
      const [a, b] = [outcome(n.left), outcome(n.right)];
      const decides = n.operator === '||';
      if (a === decides || b === decides) return decides;
      return a === undefined || b === undefined ? undefined : !decides;
    }
    if (n?.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator)) {
      const [left, right] = [unwrapExpr(n.left), unwrapExpr(n.right)];
      const [test, text] = left?.type === 'Literal' ? [right, left] : [left, right]; // minifiers swap them
      if (test?.type !== 'UnaryExpression' || test.operator !== 'typeof' || typeof text?.value !== 'string') return;
      return isObject(test.argument) ? (text.value === 'object') === n.operator.startsWith('=') : undefined;
    }
    return isObject(n) ? true : undefined;
  };

  const dead = new Set<any>();
  for (const { node, parent } of tests) {
    if (node.type === 'LogicalExpression') {
      if (node.operator !== '??' && outcome(node.left) === (node.operator === '||')) dead.add(node.right);
      continue;
    }
    const value = outcome(node.test);
    if (value === undefined) continue;
    const skipped = value ? node.alternate : node.consequent;
    if (skipped) dead.add(skipped);
    // `if (typeof globalThis === 'object') return globalThis;` ends its block. Functions declared
    // after it are hoisted, so they can still be called.
    if (node.type !== 'IfStatement' || !Array.isArray(parent?.body)) continue;
    if (!alwaysExits(value ? node.consequent : node.alternate)) continue;
    for (const next of parent.body.slice(parent.body.indexOf(node) + 1))
      if (next.type !== 'FunctionDeclaration') dead.add(next);
  }
  return dead;
}
