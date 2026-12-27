// Questions about single nodes that the flow of the global object asks (global-object-flow.ts).
import { FUNCTION_TYPES, lit } from './ast-utils.ts';
import { blockNames, functionNames, loopNames, parameterNames, patternNames, switchNames } from './bindings.ts';
import { staticPropName, unwrapExpr } from './guards.ts';

/** A name that hands its value on: no declaration, no key and no write of it. */
export function isRead(id: any, parent: any): boolean {
  switch (parent?.type) {
    case 'MemberExpression':
      return parent.object === id || parent.computed;
    case 'Property':
    case 'PropertyDefinition':
      return parent.value === id;
    case 'VariableDeclarator':
      return parent.init === id;
    case 'AssignmentExpression':
      return parent.right === id || parent.operator !== '=';
    case 'UnaryExpression':
    case 'BinaryExpression':
    case 'IfStatement':
    case 'MethodDefinition':
      return false;
  }
  return !FUNCTION_TYPES.has(parent?.type) || parent.body === id;
}

/** The function that a call runs on the spot: `f()`, or `f.call(…)` with every argument in the text. */
export function calledDirectly(call: any): any {
  const callee = unwrapExpr(call.callee);
  if (callee?.type !== 'MemberExpression' || call.type !== 'CallExpression') return callee;
  const fn = unwrapExpr(callee.object);
  const written = !call.arguments.some((arg: any) => arg.type === 'SpreadElement');
  const isFunction = fn.type === 'Identifier' || FUNCTION_TYPES.has(fn.type);
  return written && isFunction && staticPropName(callee.property, callee.computed) === 'call' ? fn : undefined;
}

/**
 * The nodes whose parts are read by GlobalObjectFlow, or only asked. A value in any other node goes to a place that
 * nobody can follow.
 */
export const READ_NODES =
  /^(?!With|Throw|ExportSpecifier|ExportDefault)(?:Program|\w*(?:Statement|Literal|Pattern|Declarator|Identifier|Specifier)|(?:Variable|Function|Class|Import|Export\w+)Declaration|(?:Object|Function|ArrowFunction|Class|Unary|Binary|Logical|Conditional|Sequence|Assignment|Update|Member|Call|New|TaggedTemplate|This|Await|Parenthesized|Chain)Expression|ClassBody|MethodDefinition|PropertyDefinition|Property|StaticBlock|SwitchCase|CatchClause|RestElement|TemplateElement|MetaProperty|Super)$/;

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
  /** What the call stores under a key. No `value`: one that cannot be read here. */
  values: { key: any; computed: boolean; value?: any }[];
  /** The functions that run at a read or a write, with the object as `this`. */
  getters: any[];
  /** Whether something is not written in the call. It may be a getter, or a method that nobody sees. */
  unread: boolean;
}

/** What a call of a function of `Object` or `Reflect` puts on its first argument. */
export function definedValues(call: any): Defined {
  const out: Defined = { values: [], getters: [], unread: false };
  const callee = unwrapExpr(call.callee);
  if (callee?.type !== 'MemberExpression' || !/^(?:Object|Reflect)$/.test(callee.object.name)) return out;
  const properties = (expr: any): any[] => {
    const parts = unwrapExpr(expr)?.type === 'ObjectExpression' ? unwrapExpr(expr).properties : [undefined];
    const known = parts.filter((p: any) => {
      const name = p?.type === 'Property' && p.kind === 'init' ? staticPropName(p.key, p.computed) : undefined;
      return name !== undefined && name !== '__proto__';
    });
    if (known.length < parts.length) out.unread = true;
    return known;
  };
  const add = (key: any, computed: boolean, descriptor: any): void => {
    const before = out.values.length;
    for (const p of properties(descriptor)) {
      const name = staticPropName(p.key, p.computed)!;
      if (name === 'value') out.values.push({ key, computed, value: p.value });
      else if (name === 'get' || name === 'set') out.getters.push(p.value);
    }
    // What a getter gives is unknown.
    if (out.values.length === before) out.values.push({ key, computed });
  };
  const [, second, third] = call.arguments;
  switch (staticPropName(callee.property, callee.computed)) {
    case 'defineProperty':
      add(second, true, third);
      break;
    case 'defineProperties':
      for (const p of properties(second)) add(p.key, p.computed, p.value);
      break;
    case 'set':
      out.values.push({ key: second, computed: true, value: third });
      break;
    case 'assign':
      for (const from of call.arguments.slice(1))
        for (const p of properties(from)) out.values.push({ key: p.key, computed: p.computed, value: p.value });
  }
  return out;
}

export function scopeNames(node: any, parent: any): string[] | undefined {
  if (FUNCTION_TYPES.has(node.type)) return parameterNames(node);
  if (FUNCTION_TYPES.has(parent?.type) && node.type === 'BlockStatement') {
    const outer = new Set(parent.params.flatMap((p: any) => patternNames(p)));
    return functionNames({ params: [], body: node }).filter((name) => name !== 'arguments' && !outer.has(name));
  }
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

/** `Object.prototype.hasOwnProperty`, also from `{}`: functions that only ask about `this`. */
export function isObjectMethod(n: any): boolean {
  if (n?.type !== 'MemberExpression' || n.computed) return false;
  if (!/^(?:hasOwnProperty|isPrototypeOf|propertyIsEnumerable|toString)$/.test(n.property.name)) return false;
  const from = unwrapExpr(n.object);
  if (from.type === 'ObjectExpression') return !from.properties.length;
  return (
    from.type === 'MemberExpression' &&
    staticPropName(from.property, from.computed) === 'prototype' &&
    from.object.type === 'Identifier' &&
    from.object.name === 'Object'
  );
}

const SYMBOLS =
  /^(?:asyncDispose|asyncIterator|dispose|hasInstance|isConcatSpreadable|iterator|match|matchAll|replace|search|species|split|toPrimitive|toStringTag|unscopables)$/;

/** The name `Symbol` in `Symbol()`, `Symbol.for()` and `Symbol.iterator`. Any other use of it may give a text. */
export function symbolName(n: any): any {
  const from = unwrapExpr(n.type === 'CallExpression' ? n.callee : n);
  if (from.type !== 'MemberExpression') return from !== n && from.type === 'Identifier' ? from : undefined;
  const name = staticPropName(from.property, from.computed) ?? '';
  const object = unwrapExpr(from.object);
  return object.type === 'Identifier' && (from === n ? SYMBOLS.test(name) : name === 'for') ? object : undefined;
}
