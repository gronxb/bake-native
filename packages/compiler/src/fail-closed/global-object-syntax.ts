// Questions about single nodes that the flow of the global object asks (global-object-flow.ts).
import { FUNCTION_TYPES, lit } from './ast-utils.ts';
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

/** A name that hands its value on: no declaration, no key, no write and no call of it. `fn.bind()` hands `fn` on. */
export function isRead(id: any, parent: any): boolean {
  switch (parent?.type) {
    case 'MemberExpression':
      if (parent.object === id) return staticPropName(parent.property, parent.computed) === 'bind';
      return parent.computed;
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

/** Whether an argument goes to a pattern or a rest instead of a plain parameter. */
export function readsRest(fn: any, index: number): boolean {
  return !parameter(fn, index) && Boolean(fn.params[index] || fn.params.at(-1)?.type === 'RestElement');
}

interface Defined {
  /** What `Object.defineProperty(object, key, { value })` stores. No `value`: one that cannot be read here. */
  values: { key: any; computed: boolean; value?: any }[];
  /** The functions that run at a read or a write, with the object as `this`. */
  getters: any[];
  /** Whether a description cannot be read here. It may have a getter. */
  unread: boolean;
}

/** The objects that an expression may be, and whether it can be nothing else. */
type ObjectsOf = (expr: any) => { found: any[]; all: boolean };
const written: ObjectsOf = (expr) =>
  expr?.type === 'ObjectExpression' ? { found: [expr], all: true } : { found: [], all: false };

/** What a call of `defineProperty` or `defineProperties` puts on its first argument. */
export function definedValues(call: any, objectsOf: ObjectsOf = written): Defined {
  const out: Defined = { values: [], getters: [], unread: false };
  const callee = unwrapExpr(call.callee);
  if (callee?.type !== 'MemberExpression' || !/^(?:Object|Reflect)$/.test(callee.object.name)) return out;
  const properties = (expr: any): any[] => {
    const { found, all } = objectsOf(unwrapExpr(expr));
    const parts = found.flatMap((object) => object.properties);
    if (!all || parts.some((p) => p.type !== 'Property')) out.unread = true;
    return parts.filter((p) => p.type === 'Property');
  };
  const add = (key: any, computed: boolean, descriptor: any): void => {
    const before = out.unread;
    out.unread = false;
    for (const p of properties(descriptor)) {
      const name = staticPropName(p.key, p.computed);
      if (name === 'value') out.values.push({ key, computed, value: p.value });
      else if (name === 'get' || name === 'set') out.getters.push(p.value);
      else if (name === undefined) out.unread = true;
    }
    if (out.unread) out.values.push({ key, computed });
    out.unread ||= before;
  };
  const [, second, third] = call.arguments;
  switch (staticPropName(callee.property, callee.computed)) {
    case 'defineProperty':
      if (second) add(second, true, third);
      break;
    case 'defineProperties':
      for (const p of properties(second)) add(p.key, p.computed, p.value);
  }
  return out;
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

/** The fixed text that a joined text starts with. */
export function textStart(n: any): string {
  if (n.type === 'TemplateLiteral') return n.quasis[0].value.cooked ?? '';
  if (n.type !== 'BinaryExpression' || n.operator !== '+') return '';
  const left = unwrapExpr(n.left);
  return String(lit(left) ?? textStart(left));
}

/** `Object.prototype.hasOwnProperty`, also from `{}`. Its functions only ask about `this`; `valueOf` returns it. */
export function isObjectMethod(n: any): boolean {
  if (n?.type !== 'MemberExpression' || n.computed || n.property.name === 'valueOf') return false;
  const from = unwrapExpr(n.object);
  if (from.type === 'ObjectExpression') return !from.properties.length;
  return (
    from.type === 'MemberExpression' &&
    staticPropName(from.property, from.computed) === 'prototype' &&
    from.object.type === 'Identifier' &&
    from.object.name === 'Object'
  );
}
