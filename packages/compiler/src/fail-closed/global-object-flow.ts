// Where the global object goes in a bundle: into variables, parameters of the functions it is handed to, and results. A
// read of a global from any of these places counts. Where the object goes to a place that cannot be followed, such as
// a property, or a read has a name that cannot be read here, nobody can say which globals are used: an `Escape`.
import { FUNCTION_TYPES, lit, walkAst } from './ast-utils.ts';
import { staticPropName, unwrapExpr } from './guards.ts';
import {
  definedValues,
  isBound,
  isFunctionText,
  isObjectMethod,
  isRead,
  parameter,
  readsRest,
  scopeNames,
  textStart,
} from './global-object-syntax.ts';

/** Where the global object leaves what can be followed. */
export interface Escape {
  node: any;
  how: 'argument' | 'array' | 'computed read' | 'export' | 'keys' | 'property' | 'result' | 'spread' | 'this' | 'throw';
}

interface Scope {
  outer: Scope | undefined;
  names: Map<string, Binding>;
}

interface Binding {
  /** Every value that is written to the variable or handed to the parameter. */
  values: Set<any>;
  /** Written with a value that cannot be read here. */
  unknown: boolean;
}

interface Program {
  calls: any[];
  /** Expressions whose value goes to a place that cannot be followed. */
  sinks: { expr: any; how: Escape['how'] }[];
  /** `object.name = expr`. */
  stores: { object: any; name?: string; expr: any }[];
  /** `object[key] = value`, where the text does not say the name. */
  late: { object: any; key: any; value: any }[];
  /** `object[key]`, where the text does not say the name. */
  computed: { object: any; key: any; node: any }[];
  /** Functions that may be called from a place that cannot be seen. */
  open: Set<any>;
}

interface Target {
  found: any[];
  /** Whether the call can run nothing but `found`. */
  all: boolean;
  args: any[];
  self?: any;
  /** The function of `Object` or `Reflect`. */
  builtin?: string;
}

/** They only ask about their first argument, or write to it. */
const HARMLESS =
  /^(?:hasOwn|has|is|getPrototypeOf|isExtensible|defineProperty|defineProperties|deleteProperty|set|assign)$/;

/** Functions of `Object` that define something on their first argument and return it. */
const RETURNS_FIRST = /^(?:assign|defineProperty|defineProperties)$/;

/** Names under which the global object may hold itself. */
const ITSELF = /^(?:globalThis|self|window|global)$/;

/** Assignments that write the value on their right, some of them only when needed. */
const HANDS_ON = /^(?:|\|\||&&|\?\?)=$/;

/** Expressions that no call can run, or not with a `this` of its choice. */
const NO_FUNCTION =
  /^(?:Literal|TemplateLiteral|UnaryExpression|BinaryExpression|ObjectExpression|ArrayExpression|ClassExpression|NewExpression)$/;

/** A value that cannot be read here. */
const UNKNOWN = { type: 'Unknown' };

/** What the programs of a bundle do with the global object. */
export class GlobalObjectFlow {
  private readonly programs: Program[] = [];
  private readonly scopes = new Map<any, Scope>();
  /** By name: what is stored in a property of this name, in any object of the bundle. */
  private readonly stored = new Map<string, Set<any>>();
  /** What each function returns. */
  private readonly returns = new Map<any, any[]>();
  private readonly usesThis = new Set<any>();
  private readonly usesArguments = new Set<any>();
  private readonly answers = new Map<any, boolean>();
  private readonly canvas: boolean;
  private readonly wanted: readonly string[];

  /** `wanted`: the names that matter. `canvas`: whether `self` is the global object too. */
  constructor(programs: any[], wanted: Iterable<string>, canvas = false) {
    this.canvas = canvas;
    this.wanted = [...wanted, 'globalThis', 'self', 'window', 'global'];
    for (const program of programs) this.programs.push(this.read(program));
    this.handToParameters();
  }

  /** Whether an expression may be the global object: whether any value it can have is. */
  mayBeGlobal(expr: any): boolean {
    const seen = new Set<any>();
    const visit = (e: any): boolean => {
      const n = unwrapExpr(e);
      if (!n) return false;
      const known = this.answers.get(n);
      if (known !== undefined) return known;
      if (seen.has(n)) return false;
      seen.add(n);
      return this.step(n, visit);
    };
    const answer = visit(expr);
    if (answer) this.answers.set(unwrapExpr(expr), true);
    else for (const n of seen) this.answers.set(n, false);
    return answer;
  }

  /** The names that are read with a key in a variable, and the places that nobody can follow. */
  leaks(): { names: Set<string>; escapes: Escape[] } {
    const names = new Set<string>();
    const escapes: Escape[] = [];
    const readBy = (key: any, node: any): void => {
      const { found, all } = this.keysOf(key);
      for (const name of found) names.add(name);
      if (!all || found.some((name) => this.isItself(name))) escapes.push({ node, how: 'computed read' });
    };
    for (const { sinks, stores, late, computed, open, calls } of this.programs) {
      for (const { object, key, value } of late)
        if (this.mayBeGlobal(object) && !this.namesOf(key).all && this.readsThis(this.functionsOf(value)))
          escapes.push({ node: object, how: 'this' });
      for (const { expr, how } of sinks) if (this.mayBeGlobal(expr)) escapes.push({ node: expr, how });
      for (const { object, name = '', expr } of stores)
        if (this.mayBeGlobal(expr) && !(ITSELF.test(name) && this.mayBeGlobal(object)))
          escapes.push({ node: expr, how: 'property' });
      for (const { object, key, node } of computed) if (this.mayBeGlobal(object)) readBy(key, node);
      for (const fn of open)
        for (const value of this.returns.get(fn) ?? [])
          if (this.mayBeGlobal(value)) escapes.push({ node: value, how: 'result' });
      for (const call of calls) this.leaksOfCall(call, readBy, escapes);
    }
    return { names, escapes };
  }

  private step(n: any, visit: (expr: any) => boolean): boolean {
    const any = (values: Iterable<any> | undefined): boolean => {
      for (const value of values ?? []) if (visit(value)) return true;
      return false;
    };
    switch (n.type) {
      case 'Identifier': {
        const binding = this.binding(n);
        return binding ? any(binding.values) : this.namesGlobal(n);
      }
      case 'ConditionalExpression':
        return any([n.consequent, n.alternate]);
      case 'LogicalExpression':
        return any([n.left, n.right]);
      case 'SequenceExpression':
        return visit(n.expressions.at(-1));
      case 'AssignmentExpression':
        return any(n.operator === '=' ? [n.right] : [n.left, n.right]);
      case 'AwaitExpression':
        return visit(n.argument);
      case 'MemberExpression': {
        const name = staticPropName(n.property, n.computed);
        return name !== undefined && this.isItself(name, visit) && visit(n.object);
      }
      case 'CallExpression':
      case 'NewExpression': {
        const callee = unwrapExpr(n.callee);
        if (isFunctionText(callee)) return !this.binding(callee.callee);
        const { found, builtin } = this.target(n);
        if (builtin && callee.object.name === 'Object' && RETURNS_FIRST.test(builtin)) return visit(n.arguments[0]);
        if (callee.type === 'MemberExpression' && staticPropName(callee.property, callee.computed) === 'valueOf')
          return visit(callee.object);
        return found.some((fn) => any(this.returns.get(fn)));
      }
    }
    return false;
  }

  /** Whether the global object holds itself under this name. */
  private isItself(name: string, mayBeGlobal = (value: any): boolean => this.mayBeGlobal(value)): boolean {
    return name === 'globalThis' || (ITSELF.test(name) && [...(this.stored.get(name) ?? [])].some(mayBeGlobal));
  }

  private readsThis({ found, all }: { found: any[]; all: boolean }): boolean {
    return !all || found.some((fn) => this.usesThis.has(fn));
  }

  private binding(id: any): Binding | undefined {
    for (let scope = this.scopes.get(id); scope; scope = scope.outer) {
      const found = scope.names.get(id.name);
      if (found) return found;
    }
    return undefined;
  }

  /** The values an expression picks from. `all`: whether it can be nothing else. */
  private choices(n: any): { parts: any[]; all: boolean } | undefined {
    switch (n.type) {
      case 'Identifier': {
        const binding = this.binding(n);
        return {
          parts: [...(binding?.values ?? [])],
          all: Boolean(binding && !binding.unknown && binding.values.size),
        };
      }
      case 'ConditionalExpression':
        return { parts: [n.consequent, n.alternate], all: true };
      case 'LogicalExpression':
        return { parts: [n.left, n.right], all: true };
      case 'AssignmentExpression':
        // `a ??= b` is one of both, `a += b` neither.
        return { parts: n.operator === '=' ? [n.right] : [n.left, n.right], all: HANDS_ON.test(n.operator) };
      case 'SequenceExpression':
        return { parts: [n.expressions.at(-1)], all: true };
    }
    return undefined;
  }

  /** Everything an expression may be, as far as `leaf` can tell. */
  private allOf<T>(expr: any, leaf: (n: any) => T[] | undefined, seen = new Set<any>()): { found: T[]; all: boolean } {
    const n = unwrapExpr(expr);
    if (!n || seen.has(n)) return { found: [], all: true };
    seen.add(n);
    const own = leaf(n);
    if (own) return { found: own, all: true };
    const choices = this.choices(n);
    if (!choices) return { found: [], all: false };
    const found: T[] = [];
    let { all } = choices;
    for (const part of choices.parts) {
      const inner = this.allOf(part, leaf, seen);
      found.push(...inner.found);
      all &&= inner.all;
    }
    return { found, all };
  }

  /** The functions an expression may be. A literal, an object, a list, a class and an instance of one are none. */
  private functionsOf(expr: any): { found: any[]; all: boolean } {
    return this.allOf(expr, (n) => (FUNCTION_TYPES.has(n.type) ? [n] : NO_FUNCTION.test(n.type) ? [] : undefined));
  }

  /** The names a computed key may have. A symbol is none, and neither is a text that starts like no wanted name. */
  private keysOf(expr: any): { found: string[]; all: boolean } {
    return this.namesOf(expr, (n) => {
      const start = textStart(n);
      return Boolean(start) && !this.wanted.some((name) => name.startsWith(start) || start.startsWith(name));
    });
  }

  /** The texts a key may be, without symbols and those to `skip`. */
  private namesOf(expr: any, skip = (_: any): boolean => false): { found: string[]; all: boolean } {
    return this.allOf(expr, (n) => {
      const text = lit(n);
      if (text !== undefined) return [String(text)];
      if (n.type === 'Literal' || skip(n)) return [];
      const symbol = n.type === 'CallExpression' ? unwrapExpr(n.callee) : n;
      const from = symbol.type === 'MemberExpression' ? unwrapExpr(symbol.object) : n === symbol ? undefined : symbol;
      return from?.type === 'Identifier' && from.name === 'Symbol' && !this.binding(from) ? [] : undefined;
    });
  }

  /** The functions that a call runs, with the arguments they get and what `this` is. */
  private target(call: any): Target {
    const callee = unwrapExpr(call.callee);
    const args = call.arguments;
    if (callee?.type !== 'MemberExpression') return { ...this.functionsOf(callee), args };
    const method = staticPropName(callee.property, callee.computed);
    const from = unwrapExpr(callee.object);
    if (method === 'call' || method === 'bind' || method === 'apply') {
      const [self, ...rest] = args;
      return { ...this.functionsCalledBy(from), args: method === 'apply' ? [] : rest, self };
    }
    if (from?.type === 'Identifier' && /^(?:Object|Reflect)$/.test(from.name) && !this.binding(from))
      return { found: [], all: true, args, builtin: method };
    // `globalThis.start()` runs a function of the bundle.
    const own = method !== undefined && this.stored.get(method);
    if (own && this.isGlobal(from)) {
      const parts = [...own].map((value) => this.functionsOf(value));
      return { found: parts.flatMap((p) => p.found), all: parts.every((p) => p.all), args };
    }
    return { found: [], all: false, args };
  }

  /** The global object as `this` of `object.method()`, where the bundle has a method of this name that reads it. */
  private receiver(call: any): any {
    const callee = unwrapExpr(call.callee);
    if (call.type !== 'CallExpression' || callee?.type !== 'MemberExpression') return undefined;
    if (!this.mayBeGlobal(callee.object)) return undefined;
    const name = staticPropName(callee.property, callee.computed);
    const { found, all } = name === undefined ? this.namesOf(callee.property) : { found: [name], all: true };
    const own = found.flatMap((key) => [...(this.stored.get(key) ?? [])]);
    // No name at all is a symbol: nobody knows what is stored there.
    const known = all && found.length > 0 && !own.some((value) => this.readsThis(this.functionsOf(value)));
    return known ? undefined : callee.object;
  }

  /**
   * The functions of the bundle that `fn.call(…)` may run. A function of the platform, such as `globalThis.setTimeout`
   * or `Object.prototype.hasOwnProperty`, reads no global from its `this`, so it adds none.
   */
  private functionsCalledBy(expr: any): { found: any[]; all: boolean } {
    const seen = new Set<any>();
    const together = (values: Iterable<any>): any[] | undefined => {
      const parts = [...values].map((value) => this.allOf(value, leaf, seen));
      return parts.every((p) => p.all) ? parts.flatMap((p) => p.found) : undefined;
    };
    const ofGlobal = (name: string | undefined): any[] | undefined =>
      name === undefined ? undefined : together(this.stored.get(name) ?? []);
    const leaf = (n: any): any[] | undefined => {
      if (FUNCTION_TYPES.has(n.type)) return [n];
      // `void 0`: calling it throws.
      if (n.type === 'Literal' || n.type === 'UnaryExpression' || isObjectMethod(n)) return [];
      if (n.type === 'Identifier') return this.binding(n) ? undefined : ofGlobal(n.name);
      if (n.type === 'MemberExpression')
        return this.isGlobal(n.object) ? ofGlobal(staticPropName(n.property, n.computed)) : undefined;
      if (n.type !== 'CallExpression') return undefined;
      const { found, all } = this.functionsOf(n.callee);
      return all ? together(found.flatMap((fn) => this.returns.get(fn) ?? [])) : undefined;
    };
    return this.allOf(expr, leaf, seen);
  }

  /** Whether an expression is the global object and can be nothing else. */
  private isGlobal(expr: any): boolean {
    return this.allOf(expr, (n) => (this.namesGlobal(n) ? [n] : undefined)).all;
  }

  private namesGlobal(n: any): boolean {
    if (n.type !== 'Identifier' || this.binding(n)) return false;
    return n.name === 'globalThis' || (this.canvas && n.name === 'self');
  }

  /** Hands every argument to its parameter and every value to its name, until no call finds another function. */
  private handToParameters(): void {
    for (let grown = true; grown;) {
      grown = false;
      for (const { late } of this.programs)
        for (const { object, key, value } of late)
          if (this.mayBeGlobal(object))
            for (const name of this.namesOf(key).found) {
              if (this.stored.get(name)?.has(value)) continue;
              this.store(name, value);
              grown = true;
            }
      for (const { calls } of this.programs)
        for (const call of calls) {
          const { found, args } = this.target(call);
          for (const fn of found)
            for (const [i, arg] of args.entries()) {
              if (arg.type === 'SpreadElement') break;
              const param = parameter(fn, i);
              const binding = param && this.binding(param);
              if (!binding || binding.values.has(arg)) continue;
              binding.values.add(arg);
              grown = true;
            }
        }
      this.answers.clear();
    }
  }

  private leaksOfCall(call: any, readBy: (key: any, node: any) => void, out: Escape[]): void {
    const { found, all, args, self, builtin } = this.target(call);
    const object = self ? this.readsThis({ found, all }) && this.mayBeGlobal(self) && self : this.receiver(call);
    if (object) out.push({ node: object, how: 'this' });
    for (const [i, arg] of args.entries()) {
      const spread = arg.type === 'SpreadElement';
      if (!spread && !builtin && all && !found.some((fn) => this.usesArguments.has(fn) || readsRest(fn, i))) continue;
      const expr = spread ? arg.argument : arg;
      if (!this.mayBeGlobal(expr)) continue;
      if (builtin && i === 0 && !spread) {
        const defined = definedValues(call, (e) =>
          this.allOf(e, (n) => (n.type === 'ObjectExpression' ? [n] : undefined)),
        );
        if (defined.unread || defined.getters.some((fn) => this.readsThis(this.functionsOf(fn))))
          out.push({ node: arg, how: 'this' });
        if (HARMLESS.test(builtin)) continue;
        if (/^(?:getOwnPropertyDescriptor|get)$/.test(builtin) && args[1] && this.mayBeGlobal(expr)) {
          readBy(args[1], call);
          continue;
        }
      }
      out.push({ node: arg, how: 'argument' });
    }
  }

  private store(name: string, value: any): void {
    const values = this.stored.get(name);
    if (values) values.add(value);
    else this.stored.set(name, new Set([value]));
  }

  private read(program: any): Program {
    const out: Program = { calls: [], sinks: [], stores: [], late: [], computed: [], open: new Set() };
    const functions: any[] = [];
    let scope: Scope | undefined;
    const sink = (expr: any, how: Escape['how']): void => {
      if (expr) out.sinks.push({ expr, how });
    };
    const store = (object: any, key: any, computed: boolean, value: any): void => {
      const name = staticPropName(key, computed);
      if (name !== undefined) this.store(name, value);
      else if (object) out.late.push({ object, key, value });
    };
    /** `expr`: null for a value that cannot be read here. */
    const write = (pattern: any, expr: any): void => {
      switch (pattern?.type) {
        case 'AssignmentPattern':
          write(pattern.left, pattern.right);
          return write(pattern.left, expr);
        case 'RestElement':
          return write(pattern.argument, null);
        case 'ArrayPattern':
          for (const element of pattern.elements) write(element, null);
          return;
        case 'Identifier': {
          const binding = this.binding(pattern);
          if (binding && expr) binding.values.add(expr);
          else if (binding) binding.unknown = true;
          return;
        }
        case 'MemberExpression': {
          if (!expr) return store(pattern.object, pattern.property, pattern.computed, UNKNOWN);
          store(pattern.object, pattern.property, pattern.computed, expr);
          out.stores.push({ object: pattern.object, name: staticPropName(pattern.property, pattern.computed), expr });
          return;
        }
        case 'ObjectPattern':
          for (const p of pattern.properties) {
            if (p.type === 'RestElement') {
              sink(expr, 'spread');
              write(p.argument, null);
              continue;
            }
            const { key: property, computed } = p;
            if (expr && staticPropName(property, computed) === undefined)
              out.computed.push({ object: expr, key: property, node: p });
            write(p.value, expr && { type: 'MemberExpression', object: expr, property, computed, optional: false });
          }
      }
    };
    const later: (() => void)[] = [];

    /** `this` and `arguments` in an arrow function are those of the function around it. */
    const usedBy = (set: Set<any>): void => {
      for (let i = functions.length - 1; i >= 0; i--) {
        set.add(functions[i]);
        if (functions[i].type !== 'ArrowFunctionExpression') break;
      }
    };

    const visit = (node: any, parent: any): void => {
      if (!node || typeof node.type !== 'string') return;
      const names = scopeNames(node);
      const before = scope;
      if (names) {
        scope = { outer: scope, names: new Map() };
        for (const name of names) scope.names.set(name, { values: new Set(), unknown: false });
      }
      switch (node.type) {
        case 'Identifier':
          this.scopes.set(node, scope!);
          if (node.name === 'arguments' && staticPropName(parent.property, parent.computed) !== 'length')
            usedBy(this.usesArguments);
          break;
        case 'ThisExpression':
          usedBy(this.usesThis);
          break;
        case 'ReturnStatement':
          if (node.argument) this.returns.get(functions.at(-1))?.push(node.argument);
          // A promise or an iterator hands the value on.
          if (functions.at(-1)?.async || functions.at(-1)?.generator) sink(node.argument, 'result');
          break;
        case 'VariableDeclarator':
          if (node.init) later.push(() => write(node.id, node.init));
          break;
        case 'ForInStatement':
        case 'ForOfStatement': {
          if (node.type === 'ForInStatement') sink(node.right, 'keys');
          const target = node.left.type === 'VariableDeclaration' ? node.left.declarations[0].id : node.left;
          // `for (const name of ['a', 'b'])`: the variable has exactly these values.
          const list = node.type === 'ForOfStatement' && unwrapExpr(node.right);
          const values = list?.type === 'ArrayExpression' ? list.elements : [null];
          for (const value of values) later.push(() => write(target, value?.type === 'SpreadElement' ? null : value));
          break;
        }
        case 'AssignmentExpression': {
          later.push(() => write(node.left, HANDS_ON.test(node.operator) ? node.right : null));
          break;
        }
        case 'UpdateExpression':
          later.push(() => write(node.argument, null));
          break;
        case 'MemberExpression':
          if (staticPropName(node.property, node.computed) !== undefined) break;
          if (parent?.type === 'AssignmentExpression' && parent.operator === '=' && parent.left === node) break;
          if (parent?.type === 'UnaryExpression' && parent.operator === 'delete') break;
          out.computed.push({ object: node.object, key: node.property, node });
          break;
        case 'Property':
          if (parent?.type !== 'ObjectExpression' || node.kind !== 'init') break;
          store(null, node.key, node.computed, node.value);
          sink(node.value, 'property');
          break;
        case 'PropertyDefinition':
          if (!node.value) break;
          store(null, node.key, node.computed, node.value);
          sink(node.value, 'property');
          break;
        case 'ArrayExpression':
          for (const e of node.elements) if (e && e.type !== 'SpreadElement') sink(e, 'array');
          break;
        case 'SpreadElement':
          if (parent?.type === 'ObjectExpression') sink(node.argument, 'spread');
          break;
        case 'ThrowStatement':
        case 'YieldExpression':
          sink(node.argument, 'throw');
          break;
        case 'ExportDefaultDeclaration':
          sink(node.declaration, 'export');
          break;
        case 'ExportSpecifier':
          this.scopes.set(node.local, scope!);
          sink(node.local, 'export');
          break;
        case 'ExportNamedDeclaration':
          for (const d of node.declaration?.declarations ?? []) if (d.init) sink(d.id, 'export');
          break;
        case 'CallExpression':
        case 'NewExpression':
          if (isFunctionText(node)) break;
          out.calls.push(node);
          for (const { key, computed, value } of definedValues(node).values)
            store(node.arguments[0], key, computed, value ?? UNKNOWN);
          break;
        case 'TaggedTemplateExpression':
          out.calls.push({
            type: 'CallExpression',
            callee: node.tag,
            arguments: [UNKNOWN, ...node.quasi.expressions],
          });
          break;
        default:
          if (!FUNCTION_TYPES.has(node.type)) break;
          this.returns.set(node, node.body.type === 'BlockStatement' ? [] : [node.body]);
          if (node.async && node.body.type !== 'BlockStatement') sink(node.body, 'result');
          if (node.type === 'FunctionDeclaration' && node.id)
            later.push(() => before?.names.get(node.id.name)?.values.add(node));
          for (const p of node.params) if (p.type !== 'Identifier') later.push(() => write(p, null));
          if (!isBound(node, parent)) out.open.add(node);
      }
      const isFunction = FUNCTION_TYPES.has(node.type);
      if (isFunction) functions.push(node);
      for (const key in node) {
        const child = node[key];
        if (!child || typeof child !== 'object') continue;
        if (Array.isArray(child)) for (const c of child) visit(c, node);
        else if (typeof child.type === 'string') visit(child, node);
      }
      if (isFunction) functions.pop();
      scope = before;
    };
    visit(program, null);
    for (const step of later) step();
    // A function whose name is used other than by calling it may be called from anywhere.
    walkAst(program, (n, parent) => {
      if (n.type === 'Identifier' && isRead(n, parent)) for (const fn of this.functionsOf(n).found) out.open.add(fn);
    });
    for (const fn of out.open) for (const p of fn.params) if (p.type === 'Identifier') write(p, null);
    return out;
  }
}
