// Shared AST unwrapping, feature-test detection, and const-alias binding resolution
// used across fail-closed member, page-element, Web API, and element-ref rule modules.
import { walkLive } from './dead-branches.ts';

export const OBJECT_PROTO_MEMBERS = new Set([
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  'constructor',
]);

export const FUNCTION_PROTO_MEMBERS = new Set([
  ...OBJECT_PROTO_MEMBERS,
  'name',
  'length',
  'call',
  'apply',
  'bind',
  'arguments',
  'caller',
]);

export function unwrap(n: any): any {
  while (
    n &&
    (n.type === 'ParenthesizedExpression' ||
      n.type === 'ChainExpression' ||
      n.type === 'TSAsExpression' ||
      n.type === 'TSNonNullExpression' ||
      n.type === 'TSSatisfiesExpression')
  ) {
    n = n.expression;
  }
  return n;
}

export function isFeatureTestPosition(node: any, parent: any): boolean {
  if (!parent) return false;
  if (parent.type === 'UnaryExpression' && (parent.operator === 'typeof' || parent.operator === '!')) return true;
  if (parent.type === 'BinaryExpression' && (/^[!=]==?$/.test(parent.operator) || parent.operator === 'in'))
    return true;
  if (parent.type === 'IfStatement' && parent.test === node) return true;
  if (parent.type === 'ConditionalExpression' && parent.test === node) return true;
  if (parent.type === 'WhileStatement' && parent.test === node) return true;
  if (parent.type === 'LogicalExpression' && parent.left === node) return true;
  // Optional call or optional chaining on the member itself: `performance.mark?.('x')` or `crypto.subtle?.digest`
  if (parent.type === 'CallExpression' && parent.optional && parent.callee === node) return true;
  if (parent.type === 'MemberExpression' && parent.optional && parent.object === node) return true;
  if (parent.type === 'ChainExpression') return true;
  return false;
}

export function buildConstBindings(
  program: any,
  dead: Set<any>,
  scopes: WeakMap<any, Set<string> | undefined>,
): Map<Set<string>, Map<string, any>> {
  const bindings = new Map<Set<string>, Map<string, any>>();
  walkLive(
    program,
    (n, parent) => {
      if (n.type === 'VariableDeclarator' && n.id?.type === 'Identifier' && n.init && parent?.kind === 'const') {
        const s = scopes.get(n.id);
        if (!s) return;
        if (!bindings.has(s)) bindings.set(s, new Map());
        bindings.get(s)!.set(n.id.name, n.init);
      }
    },
    dead,
  );
  return bindings;
}

export function resolveConstChain(
  node: any,
  scopes: WeakMap<any, Set<string> | undefined>,
  bindings: Map<Set<string>, Map<string, any>>,
): any {
  let cur = unwrap(node);
  const seen = new Set<any>();
  while (cur?.type === 'Identifier' && !seen.has(cur)) {
    seen.add(cur);
    const s = scopes.get(cur);
    const next = s ? bindings.get(s)?.get(cur.name) : undefined;
    if (!next) break;
    cur = unwrap(next);
  }
  return cur;
}

export function isGlobalThisNode(
  node: any,
  scopes: WeakMap<any, Set<string> | undefined>,
  bindings: Map<Set<string>, Map<string, any>>,
): boolean {
  const cur = resolveConstChain(node, scopes, bindings);
  return cur?.type === 'Identifier' && cur.name === 'globalThis' && !scopes.get(cur);
}
