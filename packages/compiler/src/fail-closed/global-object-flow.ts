// Where the global object goes in a bundle: into variables, parameters of the functions it is handed to, and results. A
// read of a global from any of these places counts. Where the object goes to a place that cannot be followed, such as
// a property, or a read has a name that cannot be read here, nobody can say which globals are used: an `Escape`.
// A shape that is not known completely is an `Escape` too: a bundle that carries too much works. `Function` and `eval`
// count like the object itself, as a text that they run can read every global.
//
// Not seen (the last rows of global-object-flow.test.ts show today's answers):
// - `Function` that is taken from a function and kept: `const F = run.constructor; F('return fetch')`,
//   or under a key that the text does not give whole: `run['construct' + rest]('return fetch')`.
// - The global object that the platform hands over: `event.target` of a listener on it.
// - `this` that a function outside of a class hands on whole. A bundle is not strict code, so `this` is the global object
//   in a call without an object. A part that is read from it by name counts, whoever calls the function, but not
//   what is behind it: `this.globalThis.fetch`, `this.Function('return fetch')`.
// `setTimeout('text')` needs no `Escape`: the native timers run no text, and the lint refuses it, also in packages.
import { FUNCTION_TYPES, lit, walkAst } from './ast-utils.ts';
import { ChunkLinks } from './chunk-links.ts';
import { staticPropName, unwrapExpr } from './guards.ts';
import {
  calledDirectly,
  definedValues,
  isFunctionText,
  isObjectMethod,
  isRead,
  parameter,
  READ_NODES,
  readsRest,
  scopeNames,
  symbolName,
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
  /** `object[key]` where the text does not say the name, and every key of a pattern (`name`, when the text says it). */
  reads: { object: any; key: any; node: any; name?: string }[];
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

/** Where the parts of a node go that hands them on. */
const HOW: Record<string, Escape['how']> = {
  ArrayExpression: 'array',
  ExportDefaultDeclaration: 'export',
  ExportSpecifier: 'export',
  SpreadElement: 'spread',
  ThrowStatement: 'throw',
  YieldExpression: 'throw',
};

/** Names under which the global object may hold itself. */
const ITSELF = /^(?:globalThis|self|window|global)$/;

/** Assignments that write the value on their right, some of them only when needed. */
const HANDS_ON = /^(?:|\|\||&&|\?\?)=$/;

/** They run a text, which can read every global. */
const RUNS_TEXT = /^(?:Function|eval)$/;

/** Methods of the global object, or of what runs a text, that do more with `this` than ask. */
const USES_RECEIVER = /^(?:__define[GS]etter__|call|apply|bind)$/;

/** Expressions that a call cannot run with a `this`. */
const NO_METHOD = /^(?:(?:Template)?Literal|(?:Unary|Binary|Object|Array|Class)Expression)$/;

/** Expressions that no call can run, such as `void 0`. */
const NO_CALL = /^(?:Literal|UnaryExpression)$/;

/** Expressions whose value has no properties of its own. */
const PRIMITIVE = /^(?:Literal|TemplateLiteral|UnaryExpression|BinaryExpression)$/;

/** Classes of the platform whose instances are no functions. */
const INSTANCES = /^(?:Map|Set|WeakMap|WeakSet|Date|Error|Promise)$/;

/** A value that cannot be read here. */
const UNKNOWN = { type: 'Unknown' };

/** Where a write to a name that nobody declares goes. */
const GLOBAL = { type: 'Identifier', name: 'globalThis' };

/** What the programs of a bundle do with the global object. */
export class GlobalObjectFlow {
  private readonly programs: Program[] = [];
  private readonly scopes = new Map<any, Scope>();
  /** By name: what is stored in a property of this name, in any object of the bundle. */
  private readonly stored = new Map<string, Set<any>>();
  /** The same without the keys of an object in the text, which is a new object and never the global one. */
  private readonly written = new Map<string, Set<any>>();
  /** What each function returns. */
  private readonly returns = new Map<any, any[]>();
  private readonly usesThis = new Set<any>();
  /** Each `this` outside of a class. A bundle is not strict code, so a call without an object makes it the global one. */
  private readonly looseThis = new Set<any>();
  private readonly usesArguments = new Set<any>();
  /** Expressions that a call runs on the spot, with all arguments in the text, and functions that only a name holds. */
  private readonly direct = new Set<any>();
  /** Functions of `Object` and `Reflect` that the bundle writes. */
  private readonly patched = new Set<string | undefined>();
  private readonly answers = new Map<any, boolean>();
  private readonly links: ChunkLinks;
  private readonly canvas: boolean;
  private readonly wanted: readonly string[];

  /**
   * `wanted`: the names that matter. `canvas`: whether `self` is the global object too. `fileNames`: the file of each
   * program, to follow a call into another chunk.
   */
  constructor(programs: any[], wanted: Iterable<string>, canvas = false, fileNames: readonly string[] = []) {
    this.canvas = canvas;
    this.wanted = [...wanted, 'globalThis', 'self', 'window', 'global', 'Function', 'eval'];
    for (const program of programs) this.programs.push(this.read(program));
    this.links = new ChunkLinks(programs, fileNames, (id) => !this.binding(id));
    this.handToParameters();
  }

  /** Whether an expression may be the global object: whether any value it can have is. */
  mayBeGlobal(expr: any): boolean {
    for (;;) {
      const seen = new Set<any>();
      let found = false;
      const visit = (e: any): boolean => {
        const n = unwrapExpr(e);
        if (!n) return false;
        const known = this.answers.get(n);
        if (known !== undefined) return known;
        if (seen.has(n)) return false;
        seen.add(n);
        if (!this.step(n, visit)) return false;
        this.answers.set(n, true);
        found = true;
        return true;
      };
      if (visit(expr)) return true;
      // In a circle, a "no" may rest on a node that was not finished. It holds once a pass finds no new "yes".
      if (found) continue;
      for (const n of seen) this.answers.set(n, false);
      return false;
    }
  }

  /** Whether a read from this expression counts: from the global object, or from a `this` that may be it. */
  countsReadOf(expr: any): boolean {
    return this.looseThis.has(unwrapExpr(expr)) || this.mayBeGlobal(expr);
  }

  /** The names that are read with a key in a variable, and the places that nobody can follow. */
  leaks(): { names: Set<string>; escapes: Escape[] } {
    const names = new Set<string>();
    const escapes: Escape[] = [];
    const readBy = (key: any, node: any): void => {
      const { found, all } = this.keysOf(key);
      for (const name of found) names.add(name);
      if (!all || found.some((name) => RUNS_TEXT.test(name) || this.isItself(name)))
        escapes.push({ node, how: 'computed read' });
    };
    for (const { sinks, stores, late, reads, open, calls } of this.programs) {
      for (const { object, key, value } of late)
        if (this.mayBeGlobal(object) && !this.namesOf(key).all && this.readsThis(value))
          escapes.push({ node: object, how: 'this' });
      for (const { expr, how } of sinks) if (this.mayBeGlobal(expr)) escapes.push({ node: expr, how });
      for (const { object, name = '', expr } of stores)
        if (this.mayBeGlobal(expr) && !(ITSELF.test(name) && this.isGlobal(object)))
          escapes.push({ node: expr, how: 'property' });
      for (const { object, key, node, name } of reads) {
        if (name !== undefined) {
          if (this.countsReadOf(object)) names.add(name);
        } else if (this.mayBeGlobal(object)) readBy(key, node);
      }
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
        if (binding) return any(binding.values);
        return this.namesGlobal(n) || RUNS_TEXT.test(n.name) || this.isItself(n.name, visit);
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
        return name !== undefined && (RUNS_TEXT.test(name) || this.isItself(name, visit)) && visit(n.object);
      }
      case 'CallExpression':
      case 'NewExpression': {
        const callee = unwrapExpr(n.callee);
        if (isFunctionText(callee)) return !this.binding(callee.callee);
        const { found, builtin } = this.target(n);
        if (builtin && callee.object.name === 'Object' && RETURNS_FIRST.test(builtin)) return visit(n.arguments[0]);
        if (callee.type === 'MemberExpression' && this.mayBeNamed(callee, 'valueOf')) return visit(callee.object);
        return found.some((fn) => any(this.returns.get(fn)));
      }
    }
    return false;
  }

  /** Whether the global object holds itself under this name. */
  private isItself(name: string, mayBeGlobal = (value: any): boolean => this.mayBeGlobal(value)): boolean {
    return name === 'globalThis' || (ITSELF.test(name) && [...(this.stored.get(name) ?? [])].some(mayBeGlobal));
  }

  /** Whether a value may be a function that reads its `this`. */
  private readsThis(value: any): boolean {
    const { found, all } = this.allOf(value, (n) => {
      if (FUNCTION_TYPES.has(n.type)) return [n];
      const made = n.type === 'NewExpression' && n.callee.type === 'Identifier' && !this.binding(n.callee);
      return NO_METHOD.test(n.type) || (made && INSTANCES.test(n.callee.name)) ? [] : undefined;
    });
    return !all || found.some((fn) => this.usesThis.has(fn));
  }

  private binding(id: any, from = this.scopes.get(id)): Binding | undefined {
    for (let scope = from; scope; scope = scope.outer) {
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

  /** The functions an expression may be. */
  private functionsOf(expr: any): { found: any[]; all: boolean } {
    return this.allOf(expr, (n) => (FUNCTION_TYPES.has(n.type) ? [n] : NO_CALL.test(n.type) ? [] : undefined));
  }

  /** Whether a member may have this name, as far as the text says. */
  private mayBeNamed({ property, computed }: any, name: string): boolean {
    const own = staticPropName(property, computed);
    return own === undefined ? this.namesOf(property).found.includes(name) : own === name;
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
      const symbol = symbolName(n);
      return symbol?.name === 'Symbol' && !this.binding(symbol) ? [] : undefined;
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
      const { found, all } = this.functionsOf(from);
      // A list may hold `this` and any argument.
      if (args[0]?.type === 'SpreadElement') return { found, all: false, args };
      return { found, all: all && method !== 'apply', args: args.slice(1), self: args[0] };
    }
    const builtin =
      from?.type === 'Identifier' &&
      /^(?:Object|Reflect)$/.test(from.name) &&
      !this.binding(from) &&
      !this.patched.has(undefined) &&
      !this.patched.has(method);
    const exported = method === undefined ? undefined : this.links.valuesOf(this.onlyValue(from), method);
    const functions = exported?.map((value) => this.functionsOf(value));
    if (functions) return { found: functions.flatMap((f) => f.found), all: functions.every((f) => f.all), args };
    return { found: [], all: false, args, builtin: builtin ? method : undefined };
  }

  /** What a name always holds: `require("./x.js")` in `const x = require("./x.js")`. */
  private onlyValue(n: any): any {
    const binding = n?.type === 'Identifier' ? this.binding(n) : undefined;
    return binding && !binding.unknown && binding.values.size === 1 ? unwrapExpr([...binding.values][0]) : n;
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
    const known = all && found.length > 0 && !own.some((value) => this.readsThis(value));
    return known && !found.some((key) => USES_RECEIVER.test(key)) ? undefined : callee.object;
  }

  /**
   * The functions of the bundle that `fn.call(…)` may run, to ask what they do with `this`. A function of the platform,
   * such as `globalThis.setTimeout` or `Object.prototype.hasOwnProperty`, only asks about it, so it adds none.
   */
  private functionsCalledBy(expr: any): { found: any[]; all: boolean } {
    const seen = new Set<any>();
    const together = (values: Iterable<any>): any[] | undefined => {
      const parts = [...values].map((value) => this.allOf(value, leaf, seen));
      return parts.every((p) => p.all) ? parts.flatMap((p) => p.found) : undefined;
    };
    const ofGlobal = (name: string | undefined): any[] | undefined =>
      !name || name === 'valueOf' || USES_RECEIVER.test(name) ? undefined : together(this.stored.get(name) ?? []);
    const leaf = (n: any): any[] | undefined => {
      if (FUNCTION_TYPES.has(n.type)) return [n];
      if (NO_CALL.test(n.type) || isObjectMethod(n)) return [];
      if (n.type === 'Identifier') return this.binding(n) ? undefined : ofGlobal(n.name);
      if (n.type === 'MemberExpression')
        return this.isGlobal(n.object) ? ofGlobal(staticPropName(n.property, n.computed)) : undefined;
      if (n.type !== 'CallExpression') return undefined;
      const { found, all } = this.functionsOf(n.callee);
      return all ? together(found.flatMap((fn) => this.returns.get(fn) ?? [])) : undefined;
    };
    return this.allOf(expr, leaf, seen);
  }

  /** Whether an expression is the global object and can be nothing else. Without a value, a read or a write throws. */
  private isGlobal(expr: any): boolean {
    const seen = new Set<any>();
    const every = (values: Iterable<any> | undefined): any[] | undefined =>
      [...(values ?? [])].every((value) => this.allOf(value, leaf, seen).all) ? [] : undefined;
    const leaf = (n: any): any[] | undefined => {
      if (this.namesGlobal(n)) return [n];
      // `self` that nobody declares is what the bundle writes to this name, or no name at all.
      if (n.type === 'Identifier' && ITSELF.test(n.name) && !this.binding(n)) return every(this.written.get(n.name));
      if (PRIMITIVE.test(n.type) && !n.regex) return [];
      if (n.type !== 'CallExpression') return undefined;
      const text = unwrapExpr(n.callee);
      if (isFunctionText(text) && !this.binding(text.callee)) return [n];
      const { found, all } = this.functionsOf(n.callee);
      if (!all || found.some((fn) => fn.async || fn.generator)) return undefined;
      return every(found.flatMap((fn) => this.returns.get(fn) ?? []));
    };
    return this.allOf(expr, leaf, seen).all;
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
              if (this.written.get(name)?.has(value)) continue;
              this.store(name, value);
              this.store(name, value, this.written);
              grown = true;
            }
      for (const { calls } of this.programs)
        for (const call of calls) {
          const { found, args } = this.target(call);
          const spread = args.findIndex((arg) => arg.type === 'SpreadElement');
          for (const fn of found)
            for (const i of fn.params.keys()) {
              const param = parameter(fn, i);
              const binding = param && this.binding(param);
              // Nobody knows which parameter gets what from a list, or after it.
              const unknown = spread >= 0 && i >= spread;
              if (!binding || (unknown ? binding.unknown : !args[i] || binding.values.has(args[i]))) continue;
              if (unknown) binding.unknown = true;
              else binding.values.add(args[i]);
              grown = true;
            }
        }
      this.answers.clear();
    }
  }

  private leaksOfCall(call: any, readBy: (key: any, node: any) => void, out: Escape[]): void {
    const { found, all, args, self, builtin } = this.target(call);
    const from = unwrapExpr(call.callee).object;
    if (self && this.mayBeGlobal(self)) {
      const run = this.functionsCalledBy(from);
      if (!run.all || run.found.some((fn) => this.usesThis.has(fn))) out.push({ node: self, how: 'this' });
    }
    const object = this.receiver(call);
    if (object) out.push({ node: object, how: 'this' });
    // `Function('return this')()` is the object. An empty text reads nothing.
    const isRead = (this.direct.has(call) && isFunctionText(call)) || args.every((arg) => lit(arg) === '');
    if (!isRead && (this.mayBeGlobal(call.callee) || this.makesFunction(call))) out.push({ node: call, how: 'result' });
    let exact = true;
    for (const [i, arg] of args.entries()) {
      const spread = arg.type === 'SpreadElement';
      if (spread) exact = false;
      if (exact && all && !found.some((fn) => this.usesArguments.has(fn) || readsRest(fn, i))) continue;
      if (!this.mayBeGlobal(spread ? arg.argument : arg)) continue;
      if (builtin && i === 0 && exact) {
        const defined = definedValues(call);
        if (defined.unread || defined.getters.some((fn) => this.readsThis(fn))) out.push({ node: arg, how: 'this' });
        if (HARMLESS.test(builtin)) continue;
        if (/^(?:getOwnPropertyDescriptor|get)$/.test(builtin) && args[1]) {
          readBy(args[1], call);
          continue;
        }
      }
      out.push({ node: arg, how: 'argument' });
    }
  }

  /** `f.constructor('text')` is `Function('text')`. */
  private makesFunction({ callee, arguments: args }: any): boolean {
    const n = unwrapExpr(callee);
    if (n?.type !== 'MemberExpression' || !this.mayBeNamed(n, 'constructor')) return false;
    const isText = (arg: any): boolean => arg.type === 'TemplateLiteral' || typeof lit(arg) === 'string';
    return args.some((arg: any) => isText(unwrapExpr(arg))) || this.functionsOf(n.object).found.length > 0;
  }

  private store(name: string, value: any, to = this.stored): void {
    const values = to.get(name);
    if (values) values.add(value);
    else to.set(name, new Set([value]));
  }

  private read(program: any): Program {
    const out: Program = { calls: [], sinks: [], stores: [], late: [], reads: [], open: new Set() };
    const exported: any[] = [];
    const functions: any[] = [];
    /** The nodes whose functions are declared for all of it. In any other block, the name is also known outside. */
    const bodies = new Set<any>([program]);
    let scope: Scope | undefined;
    let inClass = false;
    const sink = (expr: any, how: Escape['how']): void => {
      if (expr) out.sinks.push({ expr, how });
    };
    const store = (object: any, key: any, computed: boolean, value: any): void => {
      const name = staticPropName(key, computed);
      if (/^(?:Object|Reflect)$/.test(object?.name)) this.patched.add(name);
      if (name !== undefined) this.store(name, value);
      if (name !== undefined && object) this.store(name, value, this.written);
      if (!object || (name !== undefined && name !== '__proto__')) return;
      out.late.push(name ? { object, key: UNKNOWN, value: UNKNOWN } : { object, key, value });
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
          if (!binding) write({ type: 'MemberExpression', object: GLOBAL, property: pattern, computed: false }, expr);
          else if (expr) binding.values.add(expr);
          else binding.unknown = true;
          return;
        }
        case 'MemberExpression': {
          const { object, property, computed } = pattern;
          store(object, property, computed, expr ?? UNKNOWN);
          if (expr) out.stores.push({ object, name: staticPropName(property, computed), expr });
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
            const name = staticPropName(property, computed);
            if (expr) out.reads.push({ object: expr, key: property, node: p, name });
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
      const names = scopeNames(node, parent);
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
          if (!inClass) this.looseThis.add(node);
          break;
        case 'ReturnStatement':
          if (node.argument) this.returns.get(functions.at(-1))?.push(node.argument);
          // A promise or an iterator hands the value on.
          if (functions.at(-1)?.async || functions.at(-1)?.generator) sink(node.argument, 'result');
          break;
        case 'VariableDeclarator':
          if (node.init) later.push(() => write(node.id, node.init));
          if (node.id.type === 'Identifier' && FUNCTION_TYPES.has(unwrapExpr(node.init)?.type))
            this.direct.add(unwrapExpr(node.init));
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
        case 'AssignmentExpression':
          later.push(() => write(node.left, HANDS_ON.test(node.operator) ? node.right : null));
          break;
        case 'UpdateExpression':
          later.push(() => write(node.argument, null));
          break;
        case 'MemberExpression':
          if (staticPropName(node.property, node.computed) !== undefined) break;
          if (parent?.type === 'AssignmentExpression' && parent.operator === '=' && parent.left === node) break;
          if (parent?.type === 'UnaryExpression' && parent.operator === 'delete') break;
          out.reads.push({ object: node.object, key: node.property, node });
          break;
        case 'Property':
        case 'PropertyDefinition':
          if (!node.value || parent.type === 'ObjectPattern' || (node.kind ?? 'init') !== 'init') break;
          store(null, node.key, node.computed, node.value);
          sink(node.value, 'property');
          break;
        case 'ExportNamedDeclaration':
          for (const d of node.declaration?.declarations ?? [])
            walkAst(d.id, (n) => {
              if (n.type !== 'Identifier') return;
              sink(n, 'export');
              exported.push(n);
            });
          break;
        case 'CatchClause':
          later.push(() => write(node.param, null));
          break;
        case 'ClassDeclaration':
        case 'ClassExpression':
          sink(node.superClass, 'property');
          if (node.type === 'ClassDeclaration' && node.id) later.push(() => write(node.id, null));
          break;
        case 'CallExpression':
        case 'NewExpression':
          out.calls.push(node);
          this.direct.add(calledDirectly(node));
          for (const { key, computed, value } of definedValues(node).values)
            store(node.arguments[0], key, computed, value ?? UNKNOWN);
          break;
        case 'TaggedTemplateExpression':
          out.calls.push({ type: 'CallExpression', callee: node.tag, arguments: [UNKNOWN, ...node.quasi.expressions] });
          break;
        default:
          if (!READ_NODES.test(node.type) && !(node.type === 'SpreadElement' && parent.type !== 'ObjectExpression'))
            for (const part of Object.values<any>(node).flat())
              if (part?.type) sink(part, HOW[node.type] ?? 'property');
          if (!FUNCTION_TYPES.has(node.type)) break;
          this.returns.set(node, node.body.type === 'BlockStatement' ? [] : [node.body]);
          if (node.async && node.body.type !== 'BlockStatement') sink(node.body, 'result');
          if (node.type === 'FunctionDeclaration' && node.id)
            later.push(() => this.binding(node.id, before)?.values.add(node));
          if (node.type === 'FunctionExpression' && node.id) scope!.names.get(node.id.name)!.values.add(node);
          for (const p of node.params) if (p.type !== 'Identifier') later.push(() => write(p, null));
          bodies.add(node.body);
          if (node.type === 'FunctionDeclaration' ? !bodies.has(parent) : !this.direct.has(node)) out.open.add(node);
      }
      const isFunction = FUNCTION_TYPES.has(node.type);
      if (isFunction) functions.push(node);
      const outer = inClass;
      // A function in a class has its own `this`, unless it is a method or an arrow function.
      if (isFunction && node.type !== 'ArrowFunctionExpression') inClass = parent.type === 'MethodDefinition';
      for (const key in node) {
        const child = node[key];
        if (node.type === 'StaticBlock' || node.type === 'PropertyDefinition') inClass = key !== 'key' || outer;
        if (!child || typeof child !== 'object') continue;
        if (Array.isArray(child)) for (const c of child) visit(c, node);
        else if (typeof child.type === 'string') visit(child, node);
      }
      if (isFunction) functions.pop();
      inClass = outer;
      scope = before;
    };
    visit(program, null);
    for (const step of later) step();
    // A function whose name is used other than by calling it may be called from anywhere.
    walkAst(program, (n, parent) => {
      if (n.type === 'Identifier' && isRead(n, parent) && !this.direct.has(n)) exported.push(n);
    });
    for (const id of exported) for (const fn of this.functionsOf(id).found) out.open.add(fn);
    for (const fn of [...out.open, ...this.usesArguments])
      for (const p of fn.params) if (p.type === 'Identifier') write(p, null);
    return out;
  }
}
