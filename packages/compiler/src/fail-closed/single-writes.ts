// Variables that are written once, with the expression they hold. Only such a variable stands for that expression
// everywhere: the finished bundle writes a module's `const` as `var`, so the keyword does not tell.
import { blockNames, functionNames, loopNames, patternNames, switchNames } from './bindings.ts';
import { FUNCTION_TYPES, VISITOR_KEYS } from './ast-utils.ts';
import { staticPropName, unwrapExpr } from './guards.ts';

export interface SingleWrites {
  /** By the node that opens a scope: the names it declares. */
  names: Map<any, Set<string>>;
  /** By the node that opens a scope: what its variables hold. */
  writes: Map<any, Map<string, any>>;
  /** By the node that is read (`globalThis.X`, or the key `X` of a pattern): the expression in `writes`. */
  inits: Map<any, any>;
  /** By the node that opens a scope: its declared functions, and the arguments of a function that is called at once. */
  passed: Map<any, Map<string, any>>;
  /** By a function: its parameters that are plain names and never written again. */
  params: Map<any, Map<string, any>>;
  /** The functions with one name that is written once, whose calls return what they return. */
  bound: Set<any>;
  /** Whether a property of the global object may go into a variable, out of a function or into a call. */
  handsOnGlobal: boolean;
}

/** The places where a value is handed on. In all others the read is used, or asked for, on the spot. */
const HANDS_ON = new Set([
  'ReturnStatement',
  'ArrowFunctionExpression',
  'CallExpression',
  'LogicalExpression',
  'ConditionalExpression',
  'SequenceExpression',
  'VariableDeclarator',
  'AssignmentExpression',
  'ParenthesizedExpression',
  'ChainExpression',
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
]);

/** Nodes without a write, a scope or a child that could hold one. */
const LEAVES = new Set(['Identifier', 'Literal', 'TemplateElement', 'ThisExpression', 'Super', 'PrivateIdentifier']);

/** Kept apart from the values of variables, in `passed`. */
class Passed {
  node: any;
  constructor(node: any) {
    this.node = node;
  }
}

/** A parameter that is a plain name; kept apart too, in `params`. */
class Parameter {
  node: any;
  constructor(node: any) {
    this.node = node;
  }
}

/** The arguments of `(function (a) {})(x)` and `(function (a) {}).call(self, x)`. */
function argumentsOf(call: any): { fn: any; args: any[] } | undefined {
  const callee = unwrapExpr(call.callee);
  const byCall = callee.type === 'MemberExpression' && staticPropName(callee.property, callee.computed) === 'call';
  const fn = byCall ? unwrapExpr(callee.object) : callee;
  if (fn.type !== 'FunctionExpression' && fn.type !== 'ArrowFunctionExpression') return;
  const spread = call.arguments.findIndex((a: any) => a.type === 'SpreadElement');
  const args = spread < 0 ? call.arguments : call.arguments.slice(0, spread);
  return { fn, args: byCall ? args.slice(1) : args };
}

interface Scope {
  owner: any;
  names: Set<string>;
  /** `null`: written more than once, or with a value nobody can read here. */
  values: Map<string, any>;
}

/** `functions`: also find `params`, `bound` and `handsOnGlobal`, which costs time. */
export function singleWrites(program: any, imported?: Set<any>, functions = false): SingleWrites {
  const scopes: Scope[] = [];
  const all: Scope[] = [];
  const calledWith = new Map<any, any[]>();
  const declared: SingleWrites['names'] = new Map();
  const exported = new Set<any>();
  // `eval` and `with` can reach a function in ways nobody can see here.
  let dynamic = false;
  /** Names of variables with a property that is handed on. */
  const handedFrom = new Set<string>();
  const write = (name: string, value: any): void => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const { names, values } = scopes[i];
      if (!names.has(name)) continue;
      values.set(name, values.has(name) ? null : value);
      return;
    }
  };
  const writeUnknown = (pattern: any): void => {
    for (const name of patternNames(pattern)) write(name, null);
  };
  const writePattern = (pattern: any, value: any): void => {
    if (pattern.type === 'Identifier') return write(pattern.name, value);
    const object = unwrapExpr(value);
    if (pattern.type !== 'ObjectPattern' || object?.type !== 'Identifier') return writeUnknown(pattern);
    handedFrom.add(object.name);
    for (const p of pattern.properties) {
      if (p.type === 'RestElement' || p.value.type !== 'Identifier' || !staticPropName(p.key, p.computed))
        writeUnknown(p.type === 'RestElement' ? p.argument : p.value);
      else
        write(p.value.name, {
          type: 'MemberExpression',
          object,
          property: p.key,
          computed: p.computed,
          fromPattern: true,
        });
    }
  };
  const open = (owner: any, names: string[]): void => {
    const scope = { owner, names: new Set(names), values: new Map() };
    declared.set(owner, scope.names);
    scopes.push(scope);
    all.push(scope);
  };

  const children = (node: any): void => {
    const keys = VISITOR_KEYS[node.type] ?? Object.keys(node);
    for (const key of keys) {
      const child = node[key];
      if (!child) continue;
      if (Array.isArray(child)) {
        for (const c of child) if (c && !LEAVES.has(c.type)) visit(c, node);
      } else if (typeof child.type === 'string' && !LEAVES.has(child.type)) visit(child, node);
    }
  };
  const inside = (node: any, names: string[]): void => {
    open(node, names);
    children(node);
    scopes.pop();
  };

  function visit(node: any, parent: any): void {
    if (!node || typeof node.type !== 'string') return;
    switch (node.type) {
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        if (node.type === 'FunctionDeclaration' && node.id) write(node.id.name, new Passed(node));
        open(node, functionNames(node, imported));
        if (node.type === 'FunctionExpression' && node.id) write(node.id.name, null);
        for (const [i, p] of node.params.entries()) {
          const argument = p.type === 'Identifier' && calledWith.get(node)?.[i];
          if (argument) write(p.name, new Passed(argument));
          else if (functions && p.type === 'Identifier') write(p.name, new Parameter(p));
          else writeUnknown(p);
          visit(p, node);
        }
        // The body shares the scope of the parameters.
        if (node.body.type === 'BlockStatement') children(node.body);
        else visit(node.body, node);
        scopes.pop();
        return;
      case 'ClassDeclaration':
      case 'ClassExpression':
        if (node.type === 'ClassDeclaration' && node.id) write(node.id.name, null);
        open(node, node.id ? [node.id.name] : []);
        if (node.id) write(node.id.name, null);
        children(node);
        scopes.pop();
        return;
      case 'Program':
      case 'JSXCodeBlock':
      case 'BlockStatement':
      case 'StaticBlock':
        return inside(node, blockNames(node, imported));
      case 'SwitchStatement':
        return inside(node, switchNames(node));
      case 'CatchClause':
        open(node, patternNames(node.param));
        writeUnknown(node.param);
        children(node);
        scopes.pop();
        return;
      case 'ForStatement':
        return inside(node, loopNames(node));
      case 'ForInStatement':
      case 'ForOfStatement':
        open(node, loopNames(node));
        writeUnknown(node.left.type === 'VariableDeclaration' ? node.left.declarations[0].id : node.left);
        children(node);
        scopes.pop();
        return;
      case 'ImportDeclaration':
        for (const s of node.specifiers) write(s.local.name, null);
        return;
      case 'ExportNamedDeclaration':
        // Another module reads what is exported.
        if (node.source) return;
        for (const s of node.specifiers) if (s.local.type === 'Identifier') write(s.local.name, null);
        for (const d of node.declaration?.declarations ?? []) writeUnknown(d.id);
        exported.add(node.declaration);
        break;
      case 'ExportDefaultDeclaration':
        exported.add(node.declaration);
        break;
      case 'WithStatement':
        dynamic = true;
        break;
      case 'VariableDeclarator':
        if (node.init) writePattern(node.id, node.init);
        break;
      case 'MemberExpression':
        if (functions && HANDS_ON.has(parent?.type)) {
          const object = unwrapExpr(node.object);
          if (object.type === 'Identifier') handedFrom.add(object.name);
        }
        break;
      case 'CallExpression': {
        const call = argumentsOf(node);
        if (call) calledWith.set(call.fn, call.args);
        if (node.callee.type === 'Identifier' && node.callee.name === 'eval') dynamic = true;
        break;
      }
      case 'UpdateExpression':
        writeUnknown(node.argument);
        break;
      case 'AssignmentExpression':
        // `(b = globalThis.X).a` uses the value as well.
        if (node.operator === '=' && parent?.type === 'ExpressionStatement') writePattern(node.left, node.right);
        else writeUnknown(node.left);
        break;
    }
    children(node);
  }
  visit(program, null);

  const writes: SingleWrites['writes'] = new Map();
  const inits: SingleWrites['inits'] = new Map();
  const passed: SingleWrites['passed'] = new Map();
  const params: SingleWrites['params'] = new Map();
  const bound: SingleWrites['bound'] = new Set();
  const bind = (fn: any): void => {
    // The name of a function expression is a second way to it.
    const second = fn.type === 'FunctionExpression' && fn.id;
    if (functions && !dynamic && !fn.async && !fn.generator && !second && !exported.has(fn)) bound.add(fn);
  };
  const copies: [name: string, of: string][] = [];
  for (const { owner, values } of all) {
    for (const [name, value] of values) {
      if (value === null) {
        values.delete(name);
        continue;
      }
      if (value instanceof Parameter) {
        values.delete(name);
        if (!params.has(owner)) params.set(owner, new Map());
        params.get(owner)!.set(name, value.node);
        continue;
      }
      if (value instanceof Passed) {
        values.delete(name);
        if (!passed.has(owner)) passed.set(owner, new Map());
        passed.get(owner)!.set(name, value.node);
        if (value.node.type === 'FunctionDeclaration') bind(value.node);
        continue;
      }
      const init = unwrapExpr(value);
      if (FUNCTION_TYPES.has(init.type)) bind(init);
      if (functions && init.type === 'Identifier') copies.push([name, init.name]);
      if (init.type === 'MemberExpression' || init.type === 'Identifier' || init.type === 'CallExpression')
        inits.set(init.fromPattern ? init.property : init, init);
    }
    if (values.size) writes.set(owner, values);
  }
  // By name only, without scopes: this may say yes too often. A missed case is refused, as without `functions`.
  const globals = new Set(['globalThis']);
  for (let size = 0; size < globals.size;) {
    size = globals.size;
    for (const [name, of] of copies) if (globals.has(of)) globals.add(name);
  }
  const handsOnGlobal = [...globals].some((name) => handedFrom.has(name));
  return { names: declared, writes, inits, passed, params, bound, handsOnGlobal };
}
