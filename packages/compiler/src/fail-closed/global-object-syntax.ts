// Questions about single nodes that the flow of the global object asks (global-object-flow.ts).
import { FUNCTION_TYPES, lit, walkAst } from './ast-utils.ts';
import { blockNames, functionNames, loopNames, patternNames, switchNames } from './bindings.ts';
import { staticPropName, unwrapExpr } from './guards.ts';

/** A function that only a name holds, or that is called on the spot. */
export function isBound(fn: any, parent: any): boolean {
  if (fn.type === 'FunctionDeclaration') return !/^Export/.test(parent?.type);
  const p = parent;
  if (p?.type === 'VariableDeclarator') return p.id.type === 'Identifier';
  if (p?.type === 'ParenthesizedExpression' || p?.type === 'ChainExpression') return true;
  if (p?.type === 'MemberExpression') return /^(?:call|apply)$/.test(staticPropName(p.property, p.computed) ?? '');
  return /^(?:Call|New)Expression$/.test(p?.type) && unwrapExpr(p.callee) === fn;
}

/** A name that hands its value on: no declaration, no key, no write and no call of it. */
export function isRead(id: any, parent: any): boolean {
  switch (parent?.type) {
    case 'MemberExpression':
      return parent.computed && parent.property === id;
    case 'Property':
      return parent.value === id;
    case 'VariableDeclarator':
      return parent.init === id;
    case 'AssignmentExpression':
      return parent.right === id;
    case 'CallExpression':
    case 'NewExpression':
      return parent.callee !== id;
    case 'UnaryExpression':
    case 'BinaryExpression':
    case 'IfStatement':
    case 'MethodDefinition':
    case 'PropertyDefinition':
      return parent.type === 'PropertyDefinition' && parent.value === id;
  }
  return !FUNCTION_TYPES.has(parent?.type) || parent.body === id;
}

export function parameter(fn: any, index: number): any {
  const p = fn.params[index];
  const name = p?.type === 'AssignmentPattern' ? p.left : p;
  return name?.type === 'Identifier' ? name : undefined;
}

/** Whether a function can reach an argument that has no plain parameter: a pattern, a rest or `arguments`. */
export function readsRest(fn: any, index: number): boolean {
  if (fn.params[index] || fn.params.at(-1)?.type === 'RestElement') return true;
  let found = false;
  walkAst(fn.body, (n) => (found ||= n.type === 'Identifier' && n.name === 'arguments'));
  return found;
}

export function scopeNames(node: any): string[] | undefined {
  if (FUNCTION_TYPES.has(node.type)) return functionNames(node);
  switch (node.type) {
    case 'Program':
    case 'BlockStatement':
    case 'StaticBlock':
      return blockNames(node);
    case 'SwitchStatement':
      return switchNames(node);
    case 'CatchClause':
      return patternNames(node.param);
    case 'ForStatement':
    case 'ForInStatement':
    case 'ForOfStatement':
      return loopNames(node);
    case 'ClassExpression':
      return node.id ? [node.id.name] : [];
  }
  return undefined;
}

/** `Function('return this')`, also with `new`. */
export function isFunctionText(n: any): boolean {
  return (
    (n?.type === 'CallExpression' || n?.type === 'NewExpression') &&
    n.callee.type === 'Identifier' &&
    n.callee.name === 'Function' &&
    n.arguments.length === 1 &&
    /^\s*return\s+this\s*;?\s*$/.test(lit(n.arguments[0]) ?? '')
  );
}
