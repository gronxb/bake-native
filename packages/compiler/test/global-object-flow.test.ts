// The global object may go from hand to hand. The build counts the globals that are read wherever it can follow it, and
// where it cannot, every group of globals counts: a bundle that carries too much works, one that carries too little does not.
import { minifySync, parseAst } from 'vite';
import { describe, expect, test } from 'vitest';
import { globalUsage, scanBundleCapabilities } from '../src/fail-closed/globals.ts';

const ALL = ['dialogs', 'matchMedia', 'webCrypto', 'webFetch', 'webSocket'];

/** The groups that both scans count in the files of a bundle, also when they are minified. */
function groups(...files: string[]): string[] {
  const of = (codes: string[]): string[][] => {
    const programs = codes.map((code) => parseAst(code));
    return [globalUsage(programs).bundles, scanBundleCapabilities(programs).usage.bundles].map((s) => [...s].sort());
  };
  const [found, ...others] = [
    ...of(files),
    ...of(files.map((code) => minifySync('a.js', code, { module: true }).code)),
  ];
  for (const other of others) expect(other).toEqual(found);
  return found!;
}

describe('the global object that is handed on', () => {
  test.each<[string, string, string[]]>([
    ['to a named function', 'function load(g) { return g.fetch("/"); } use(load(globalThis));', ['webFetch']],
    [
      'to a function in a variable',
      'const load = (g) => g.fetch("/"); use(load(globalThis), load(globalThis));',
      ['webFetch'],
    ],
    [
      'to a parameter with a default',
      'function load(g = client) { return g.fetch("/"); } use(load(globalThis));',
      ['webFetch'],
    ],
    ['as a default', 'function load(g = globalThis) { return g.fetch("/"); } use(load(), load(client));', ['webFetch']],
    [
      'through two functions',
      'function a(g) { return b(1, g); } function b(n, g) { return g.confirm(n); } use(a(globalThis));',
      ['dialogs'],
    ],
    ['as the second of two values', 'let g; g = client; g = g || globalThis; use(g.fetch);', ['webFetch']],
    ['in a property', 'const env = { root: globalThis }; use(env.root.fetch);', ALL],
    [
      'in a property that is written later',
      'const env = {}; env.root = globalThis; use(() => new env.root.WebSocket(url));',
      ALL,
    ],
    ['by a method', 'const env = { get() { return globalThis; } }; use(env.get().fetch);', ALL],
    ['by a function that is handed on', 'function get() { return globalThis; } use(get);', ALL],
    ['to an unknown function', 'use(globalThis);', ALL],
    ['to a method', 'client.start(globalThis);', ALL],
    ['to a constructor', 'use(new Client(globalThis));', ALL],
    ['in a list', 'const all = [globalThis]; for (const g of all) use(g.fetch);', ALL],
    ['under a computed key', 'const env = make(); env[key] = globalThis; use(env);', ALL],
    ['in itself under a usual name', 'globalThis.window = globalThis; use(globalThis.window.fetch);', ['webFetch']],
    ['in itself under another name', 'globalThis.root = globalThis;', ALL],
    ['as a copy', 'const env = { ...globalThis }; use(env.fetch);', ALL],
    ['by an export', 'const g = globalThis; export { g };', ALL],
    ['by a loop over the keys', 'for (const name in globalThis) use(name);', ALL],
    ['by a list of the keys', 'use(Object.keys(globalThis));', ALL],
    ['by a name that is known when the app runs', 'use(globalThis[name()]);', ALL],
    ['by a name in a variable', "const name = 'fetch'; use(globalThis[name]);", ['webFetch']],
    ['by the names of a list', "for (const name of ['app', 'fetch']) use(globalThis[name]);", ['webFetch']],
    ['by the names of an unknown list', 'for (const name of names) use(globalThis[name]);', ALL],
    [
      'by a name in a parameter',
      "function read(g, name) { return g[name]; } use(read(globalThis, 'fetch'), read(globalThis, 'confirm'));",
      ['dialogs', 'webFetch'],
    ],
    ['by a name in a pattern', 'const { [name()]: value } = globalThis; use(value);', ALL],
    ['by its description', "use(Object.getOwnPropertyDescriptor(globalThis, 'fetch').value);", ['webFetch']],
    [
      'in an object that is read by any name',
      'const env = { root: globalThis }; const g = env[name()]; use(g.fetch);',
      ALL,
    ],
    ['in an object with a loop over it', 'const env = { root: globalThis }; for (const k in env) use(k);', ALL],
    ['in an object that is handed to an unknown function', 'use({ root: globalThis });', ALL],
    ['in an object of somebody else', 'const env = make(); env.root = globalThis;', ALL],
    ['in a field of a class', 'class Client { root = globalThis; } use(new Client());', ALL],
    ['by a method as `this`', 'client.load.call(globalThis);', ALL],
    ['by `apply`', 'client.load.apply(globalThis, []);', ALL],
    [
      'by a function that is one of its own',
      'globalThis.load = function () { return this.fetch; }; use(globalThis.load());',
      ALL,
    ],
    [
      'through variables that hold each other',
      'let a = client, b = a; a = b; use(b.fetch); b = globalThis; use(a.fetch);',
      ['webFetch'],
    ],
    ['as the first of two values', 'let g = globalThis; use((g ||= client).fetch);', ['webFetch']],
    [
      'by a key that is written on the way',
      "let g, name; use((g = globalThis)[(name = 'fetch')] ?? g[name]);",
      ['webFetch'],
    ],
    ['by an unknown key that is written on the way', 'let g, k; use((g = globalThis)[(k = name())] ?? g[k]);', ALL],
    [
      'as `this` of a function that may be another one',
      'const get = () => globalThis.app ?? client.load; get().call(globalThis);',
      ALL,
    ],
    [
      'as `this` of a function that the bundle put in the place of one of the runtime',
      'globalThis.setTimeout = function () { use(this.fetch); }; globalThis.setTimeout.call(globalThis);',
      ALL,
    ],
    [
      'as `this` of a method that has the name of a function of the runtime',
      'const timers = first ? globalThis : client; timers.setTimeout.call(globalThis);',
      ALL,
    ],
    [
      'as `this` of a global that is written with an unknown value',
      '[globalThis.load] = client.all; globalThis.load.call(globalThis);',
      ALL,
    ],
    ['as `this`', '(function () { use(this.fetch); }).call(globalThis);', ALL],
    [
      'as `this` of a method that is called on a variable',
      'const g = globalThis; g.load = function () { return this.fetch("/"); }; g.load();',
      ALL,
    ],
    [
      'as `this` of a method that is called on a parameter',
      'function start(g) { g.load(); } globalThis.load = function () { this.fetch("/"); }; start(globalThis); start(client);',
      ALL,
    ],
    [
      'as `this` of a method that is defined on it',
      "Object.defineProperty(globalThis, 'load', { value() { return this.fetch; } }); use(globalThis.load());",
      ALL,
    ],
    [
      'as `this` of a getter that is defined on it',
      "Object.defineProperty(globalThis, 'app', { get() { return this.fetch; } }); use(globalThis.app);",
      ALL,
    ],
    [
      'as `this` of a method under a name that is known when the app runs',
      'globalThis[name()] = function () { return this.fetch; };',
      ALL,
    ],
    ['as `this` of a function that something else made, under an unknown name', 'globalThis[name()] = make();', ALL],
    ['as `this` of a function in a list, under an unknown name', '[globalThis[name()]] = make();', ALL],
    [
      'as `this` of a method that is defined under an unknown name',
      'Object.defineProperty(globalThis, name(), { value() { return this.fetch; } });',
      ALL,
    ],
    [
      'as `this` of a method under a name in a parameter',
      'function add(g, name, fn) { g[name] = fn; } add(globalThis, "load", function () { return this.fetch; }); use(globalThis.load());',
      ALL,
    ],
    [
      'as `this` of a method that a function defines under a name in a parameter',
      'function add(g, name, value) { Object.defineProperty(g, name, { value }); } add(globalThis, "load", make()); use(globalThis.load());',
      ALL,
    ],
    [
      'as `this` of a method under a symbol',
      "const key = Symbol.for('load'); globalThis[key] = make(); use(globalThis[key]());",
      ALL,
    ],
    [
      'as `this` of a getter in a variable',
      "const app = { get() { return this.fetch; } }; Object.defineProperty(globalThis, 'app', app); use(globalThis.app);",
      ALL,
    ],
    ['as `this` of a getter that something else made', "Object.defineProperty(globalThis, 'app', make());", ALL],
    ['as `this` of getters that something else made', 'Object.defineProperties(globalThis, make());', ALL],
    ['by a promise', '(async () => globalThis)().then((g) => g.fetch("/"));', ALL],
    [
      'by a promise of a named function',
      'async function find() { return globalThis; } find().then((g) => g.fetch("/"));',
      ALL,
    ],
    ['by a generator', 'function* find() { return globalThis; } use(find().next().value.fetch);', ALL],
    ['by `Object.assign`', 'use(Object.assign(globalThis, { a: 1 }).fetch);', ['webFetch']],
    [
      'by `Object.defineProperty`',
      "const g = Object.defineProperty(globalThis, 'a', { value: 1 }); use(g.fetch);",
      ['webFetch'],
    ],
    ['by `Object.defineProperties`', 'use(Object.defineProperties(globalThis, {}).fetch);', ['webFetch']],
    ['to a template tag', 'client.tag`${globalThis}`;', ALL],
    [
      'to a template tag of the bundle',
      'function tag(_, g) { return g.fetch; } use(tag`${globalThis}`);',
      ['webFetch'],
    ],
    ['by `valueOf`', 'use(globalThis.valueOf().fetch);', ['webFetch']],
    ['by a borrowed `valueOf`', 'use(Object.prototype.valueOf.call(globalThis).fetch);', ALL],
    ['by a bound function', 'const get = () => globalThis; const again = get.bind(null); use(again().fetch);', ALL],
    ['to `arguments`', 'function load(g) { return arguments[0].fetch; } use(load(globalThis));', ALL],
    ['by its own name in a list', "for (const name of ['app', 'globalThis']) use(globalThis[name].fetch);", ALL],
    [
      'to a function that gets a list before it',
      'function load(path, g) { return g.fetch(path); } function run(...a) { return load(...a, globalThis); } run("/");',
      ALL,
    ],
    [
      'by a name that `apply` hands over',
      'function read(k) { return globalThis[k]; } read("Date"); read.apply(null, ["fetch"])("/");',
      ALL,
    ],
    ['to a class in a variable', 'const C = class { constructor(g) { g.fetch("/"); } }; new C(globalThis);', ALL],
    ['to a proxy', 'const run = new Proxy((g) => g.fetch("/"), {}); run(globalThis);', ALL],
    [
      'by a function that writes it to itself and to another object',
      'function put(o) { o.self = globalThis; } const env = {}; put(globalThis); put(env); env.self.fetch("/");',
      ALL,
    ],
    [
      'to a function of `Reflect` under a name in a parameter',
      'function read(m) { return Reflect[m](globalThis, "fetch"); } read("get")("/");',
      ALL,
    ],
    [
      'to a function of `Object` under a name in a parameter',
      'function read(m) { return Object[m](globalThis, "fetch"); } read("getOwnPropertyDescriptor").value("/");',
      ALL,
    ],
    ['by a pattern in a pattern', 'const { globalThis: { fetch: f } } = globalThis; f("/");', ['webFetch']],
    [
      'by a pattern in a default',
      'function load(g, { fetch: f } = g) { return f("/"); } load(globalThis);',
      ['webFetch'],
    ],
    ['by a text from a symbol', 'const k = Symbol.keyFor(Symbol.for("fetch")); const f = globalThis[k]; f("/");', ALL],
    [
      'as `this` of a getter that is written later',
      'const d = {}; d.get = function () { return this.fetch; }; Object.defineProperty(globalThis, "requestFn", d); const f = globalThis.requestFn; f("/");',
      ALL,
    ],
    [
      'as a default, where the body has a variable of its name',
      'function load(g = globalThis) { var globalThis; return g.fetch("/"); } load();',
      ['webFetch'],
    ],
    [
      'by a function from a text in a variable',
      'const root = Function("return this"); root().fetch("/"); use(root().app);',
      ALL,
    ],
    ['by a function from a text that `call` runs', 'use(Function("return this").call(null).fetch);', ALL],
    ['by a text', 'const g = (0, eval)("this"); g.fetch("/");', ALL],
    ['by a function from another text', 'use(new Function("return fetch")());', ALL],
    ['by a constructor that is handed on', 'const F = Function; use(F("return this")().fetch);', ALL],
    ['by `Function` that the object holds', 'use(globalThis.Function("return this")().fetch);', ALL],
    ['by a class that extends `Function`', 'class F extends Function {} use(new F("return fetch")());', ALL],
    [
      'by a name that a list hands over',
      'function read(k) { return globalThis[k]; } read("Date"); read(...names)("/");',
      ALL,
    ],
    [
      'by a name that `call` takes from a list',
      'function read(k) { return globalThis[k]; } read("Date"); read.call(...names)("/");',
      ALL,
    ],
    [
      'by a name that `bind` hands over',
      'function read(k) { return globalThis[k]; } read("Date"); read.bind(null, "fetch")()("/");',
      ALL,
    ],
    [
      'by a name that a function hands to itself',
      'const read = function again(k, n) { return n ? again("fetch", 0) : globalThis[k]; }; read("Date", 1)("/");',
      ['webFetch'],
    ],
    ['by a name that was thrown', 'try { run(); } catch (k) { if (use()) k = "Date"; globalThis[k]("/"); }', ALL],
    ['by an exported function', 'export const get = () => globalThis;', ALL],
    ['by a name that another chunk hands over', 'export const read = (k) => globalThis[k]; read("Date");', ALL],
    ['by an export that is written later', 'export let g; g = globalThis;', ALL],
    ['by an export from a pattern', 'export const { globalThis: g } = globalThis;', ALL],
    [
      'to a method that is named `call`',
      'const rpc = { call(a, g) { return g.fetch("/"); } }; rpc.call(1, globalThis);',
      ALL,
    ],
    [
      'to a function of the runtime by `call`',
      'function load(g) { g.fetch("/"); } setTimeout.call(null, load, 0, globalThis);',
      ALL,
    ],
    ['to a function that `apply` runs', 'function load(g) { g.fetch("/"); } load.apply(null, ...[[globalThis]]);', ALL],
    ['in a variable that nobody declares', 'use((root = globalThis), root.fetch);', ALL],
    [
      'as `this` of a method that `Reflect.set` stores',
      'Reflect.set(globalThis, "load", function () { return this.fetch; }); globalThis.load();',
      ALL,
    ],
    [
      'as `this` of a method that `Object.assign` copies',
      'const o = {}; o[name()] = function () { return this.fetch; }; Object.assign(globalThis, o); globalThis.load();',
      ALL,
    ],
    [
      'as `this` of a method that a getter gives',
      'Object.defineProperty(globalThis, "load", { get: () => function () { return this.fetch; } }); globalThis.load();',
      ALL,
    ],
    [
      'as `this` of a getter from `__defineGetter__`',
      'globalThis.__defineGetter__("app", function () { return this.fetch; });',
      ALL,
    ],
    [
      'as `this` of a method of its prototype',
      'const p = {}; p[name()] = function () { return this.fetch; }; globalThis.__proto__ = p;',
      ALL,
    ],
    ['as `this` of an instance of an unknown class', 'globalThis[name()] = new Client();', ALL],
    [
      'to a function that the bundle writes to `Object`',
      'Object.is = function (g, k) { return g[k]; }; use(Object.is(globalThis, "fetch"));',
      ALL,
    ],
    [
      'in a description in a variable',
      "const app = { value: 1 }; Object.defineProperty(globalThis, 'app', app); use(app);",
      ALL,
    ],
    ['by a function from the constructor of a function', 'use((function () {}).constructor("return fetch")());', ALL],
    ['by a function from the constructor of a named function', 'function run() {} use(run.constructor(text)());', ALL],
    ['by a function from the constructor of a method', "use(client.run['constructor']('return fetch')());", ALL],
    [
      'by a function that is declared in a block and called outside of it',
      '{ function read(k) { return globalThis[k]; } read("Date"); } read("fetch")("/");',
      ALL,
    ],
    ['by `Reflect.get` of its own name', "use(Reflect.get(globalThis, 'globalThis').fetch);", ALL],
  ])('%s', (_, code, expected) => {
    expect(groups(code)).toEqual(expected);
  });

  // `globalThis.window` is the object itself only when it may be stored there. Each way to store it must count.
  test.each<[string, string, string[]]>([
    ['by a write', 'globalThis.window = globalThis;', ['webFetch']],
    ['by a write when it is missing', 'globalThis.window ??= globalThis;', ['webFetch']],
    ['by a write of a variable', 'const g = globalThis; g.window = g;', ['webFetch']],
    ['by a write of a result', 'function get() { return globalThis; } globalThis.window = get();', ['webFetch']],
    ['by a write of a parameter', 'function set(g, w) { g.window = w; } set(globalThis, globalThis);', ['webFetch']],
    ['by a default in a pattern', '({ w: globalThis.window = globalThis } = client);', ['webFetch']],
    ['by a write to another object', 'const x = client; x.window = globalThis;', ALL],
    ['by a write under a name in a list', "for (const name of ['app', 'window']) globalThis[name] = globalThis;", ALL],
    ['in an object', 'const x = { window: globalThis }; use(x);', ALL],
    ['in an object that is spread', 'const x = { ...{ window: globalThis } }; use(x);', ALL],
    ['by `Object.assign`', 'Object.assign(globalThis, { window: globalThis });', ALL],
    ['by `Object.defineProperty`', "Object.defineProperty(globalThis, 'window', { value: globalThis });", ALL],
    ['by a getter', "Object.defineProperty(globalThis, 'window', { get: () => globalThis });", ALL],
    ['by a list', '[globalThis.window] = [globalThis];', ALL],
  ])('under the name `window` %s', (_, code, expected) => {
    expect(groups(`${code} use(globalThis.window.fetch);`)).toEqual(expected);
  });

  test('a read of the bare name `window`', () => {
    expect(groups('globalThis.window = globalThis; use(window.fetch);')).toEqual(['webFetch']);
  });

  // An answer about one expression must not change the answer about another one.
  describe('the order of the statements', () => {
    const inEachOrder = <T>(list: T[]): T[][] =>
      list.length < 2
        ? [list]
        : list.flatMap((first, i) => inEachOrder(list.filter((_, j) => j !== i)).map((rest) => [first, ...rest]));

    test.each<[string, string[]]>([
      ['a property of another object in an object', ['use({ a: event.self });', 'self.fetch("/");']],
      ['a property of another object in a list', ['use([event.self]);', 'self.fetch("/");']],
      ['a property of another object as an argument', ['use(event.self);', 'self.fetch("/");']],
      ['a function that returns it', ['use(async () => event.self);', 'self.fetch("/");']],
      ['a variable that holds it', ['var a = event.self;', 'use([a]);', 'self.fetch("/");']],
      ['two variables that hold each other', ['var a = b;', 'var b = a || self;', 'use(event[a]);', 'b.fetch("/");']],
    ])('does not matter with %s', (_, statements) => {
      const all = ['globalThis.self = globalThis;', ...statements];
      for (const order of inEachOrder(all)) {
        expect(groups(order.join('\n')), order.join(' ')).toEqual(['webFetch']);
        if (!order.some((line) => line.startsWith('var'))) expect(groups(...order), 'as files').toEqual(['webFetch']);
      }
    });
  });

  test.each<[string, string, string[]]>([
    ['`Function`', 'const k = "Function"; use(globalThis[k]("return fetch")(), k);', ALL],
    ['`eval` in a parameter', 'const f = (k) => globalThis[k]; use(f("eval")("fetch"), f("eval"));', ALL],
    [
      '`Function` in a pattern',
      'const k = "Function"; const { [k]: F } = globalThis; use(F("return fetch"), F, k);',
      ALL,
    ],
    ['`Function` by `Reflect.get`', 'use(Reflect.get(globalThis, "Function")("return fetch"));', ALL],
    ['`eval` by its description', 'use(Object.getOwnPropertyDescriptor(globalThis, "eval").value("fetch"));', ALL],
    ['`Function` that is put together', 'use(globalThis["Funct" + rest]("return fetch"));', ALL],
    ['`constructor`', 'const k = "constructor"; use(client.run[k]("return fetch"), k);', ALL],
    [
      '`constructor` in a parameter',
      'const f = (k) => client.run[k]("return fetch"); use(f("constructor"), f("a"));',
      ALL,
    ],
    [
      '`valueOf` in a parameter',
      'const f = (k) => globalThis[k]().alert; use(f("valueOf"), f("valueOf"));',
      ['dialogs'],
    ],
  ])('counts what a key in a variable reads: %s', (_, code, expected) => {
    expect(groups(code)).toEqual(expected);
  });

  // node-fetch and others find the global object with questions, and bind a function of it to it.
  const find = (last: string): string =>
    `function get() { if (typeof self !== "undefined") return self; if (typeof window !== "undefined") return window; ${last} }`;
  test.each<[string, string, string[]]>([
    ['a function that finds it', `${find('return globalThis;')} const g = get(); use(g.fetch.bind(g));`, ['webFetch']],
    ['a function that may find nothing', `${find('')} const g = get(); use(g.fetch.bind(g));`, []],
    [
      'a chain of questions',
      'const g = (typeof self === "object" && self) || (typeof window === "object" && window) || globalThis; use(g.fetch.bind(g));',
      ['webFetch'],
    ],
    ["`Function('return this')()`", 'const g = Function("return this")(); use(g.fetch.bind(g));', ['webFetch']],
    [
      'a function that may give another object',
      `${find('return pick ? client : globalThis;')} const g = get(); use(g.fetch.bind(g));`,
      ALL,
    ],
    [
      '`self` that may be another object',
      'globalThis.self = client; const g = pick ? self : globalThis; use(g.fetch.bind(g));',
      ALL,
    ],
    [
      'a function that finds it, beside an object with the key `window`',
      `const metrics = { window: client }; ${find('return globalThis;')} const g = get(); use(metrics, g.fetch.bind(g));`,
      ['webFetch'],
    ],
    [
      '`window` that is copied from an object',
      'Object.assign(globalThis, { window: client }); const g = pick ? window : globalThis; use(g.fetch.bind(g));',
      ALL,
    ],
    [
      '`window` under a key in a variable',
      'for (const key of ["window", "a"]) globalThis[key] = client; const g = pick ? window : globalThis; use(g.fetch.bind(g));',
      ALL,
    ],
    ['an async function', `async ${find('return globalThis;')} const g = get(); use(g.fetch.bind(globalThis));`, ALL],
    [
      'a function of the bundle that keeps it',
      `${find('return globalThis;')} const g = get(); g.fetch = function () { use(this); }; use(g.fetch.bind(g));`,
      ALL,
    ],
    [
      '`window` of a new prototype',
      'globalThis.__proto__ = { window: x }; const g = pick ? window : globalThis; use(g.fetch.bind(globalThis));',
      ALL,
    ],
    [
      '`window` of a prototype that a function sets',
      'Object.setPrototypeOf(globalThis, { window: x }); const g = pick ? window : globalThis; use(g.fetch.bind(globalThis));',
      ALL,
    ],
    [
      'an unknown object under a key that is put together',
      'globalThis[pre + "dow"] = client; const g = pick ? window : globalThis; use(g.fetch.bind(globalThis));',
      ALL,
    ],
    [
      'an object that keeps its `this`, under a key that is put together',
      'const client = { fetch() { use(this); } }; globalThis[pre + "dow"] = client; const g = pick ? window : globalThis; use(g.fetch.bind(globalThis));',
      ALL,
    ],
  ])('a function that is bound to the global object from %s', (_, code, expected) => {
    expect(groups(code)).toEqual(expected);
  });

  // The limits that global-object-flow.ts names. A build with one of these lacks `fetch`.
  test.each([
    [
      '`Function` that is taken from a function and kept',
      'const F = client.run.constructor; use(F("return fetch"), F);',
    ],
    ['a constructor that gets its text in a variable', 'use(client.run.constructor(text)());'],
    ['a constructor under a key that is put together', 'use(client.run["construct" + rest]("return fetch")());'],
    ['the target of an event', 'globalThis.addEventListener("app", (event) => event.target.fetch("/"));'],
    [
      '`this` that a function hands on whole',
      'function load() { const g = this; return g.fetch("/") ?? g; } use(load(), load());',
    ],
    [
      'a name from a variable that is read from `this`',
      'function read(name) { return this[name]; } use(read("fetch"), read("app"));',
    ],
    ['the object behind `this`', 'function load() { return this.globalThis.fetch("/"); } use(load(), load());'],
    ['`Function` behind `this`', 'function load() { return this.Function("return fetch")(); } use(load(), load());'],
    ['a timer that gets a text, which the lint refuses', 'setTimeout("fetch(\'/\')");'],
  ])('does not see %s', (_, code) => {
    expect(groups(code)).toEqual([]);
  });

  test.each([
    ['in a function', 'function load() { return this.fetch("/"); } use(load(), load());'],
    ['by a name in quotes', 'function load() { return this["fetch"]("/"); } use(load(), load());'],
    ['by a pattern', 'function load() { const { fetch: f } = this; return f("/"); } use(load(), load());'],
    ['in an arrow function of a function', 'function load() { return () => this.fetch("/"); } use(load(), load());'],
    [
      'in a function of a class method',
      'class A { run() { return function () { return this.fetch("/"); }; } } use(A);',
    ],
    ['in a method of an object', 'use({ load() { return this.fetch("/"); } });'],
    ['outside of every function', 'use(() => this.fetch("/"));'],
    [
      'in a computed key of a class',
      'function make() { return class { [this.fetch.name] = 1; }; } use(make(), make());',
    ],
  ])('a part that is read from `this` by name %s', (_, code) => {
    expect(groups(code)).toEqual(['webFetch']);
  });

  test.each([
    [
      'in a class',
      'class A { a = this.fetch; static { use(this.fetch); } run() { return () => this.fetch("/"); } } use(A);',
    ],
    ['as a write', 'function Client(f) { this.fetch = f; } use(new Client(1), new Client(2));'],
  ])('no part that is named on `this` %s', (_, code) => {
    expect(groups(code)).toEqual([]);
  });

  test('a new instance of the same class is no text', () => {
    expect(groups('class A { copy() { return new this.constructor(this.size); } } use(A);')).toEqual([]);
  });

  test('a default in a pattern that is named `window`', () => {
    expect(groups('const { window = globalThis } = client; use(window.fetch);')).toEqual(['webFetch']);
  });

  // The build then asks the host app for binary `fetch()`, although nothing names `fetch`.
  test('says when it cannot follow the object', () => {
    expect(globalUsage([parseAst('use(globalThis);')]).everything).toBe(true);
    expect(globalUsage([parseAst('use(globalThis.fetch);')]).everything).toBe(false);
  });

  test('in a property that another chunk reads', () => {
    expect(groups('export const env = {}; env.root = globalThis;', 'use(env.root.fetch);')).toEqual(ALL);
  });

  test.each([
    ['a read of something else', 'function start(g) { g.app = 1; use(g.app); } start(globalThis);'],
    ['a question', 'use("app" in globalThis, globalThis === client, typeof globalThis, !globalThis);'],
    [
      '`Object` functions that only ask',
      'use(Object.prototype.hasOwnProperty.call(globalThis, "app"), Object.getPrototypeOf(globalThis));',
    ],
    ['a definition', 'Object.defineProperty(globalThis, "app", { value: 1 }); Object.assign(globalThis, { app: 1 });'],
    [
      'the `this` of a function of the runtime',
      'use(setTimeout.bind(globalThis), globalThis.setTimeout.bind(globalThis));',
    ],
    [
      'the `this` of a function of the runtime that a function returns',
      `function find() { const run = globalThis.queueMicrotask; return typeof run === 'function' ? run : void 0; }
      const run = find(); if (run !== void 0) run.call(globalThis, done);`,
    ],
    [
      'the `this` of a wrapped function of the runtime',
      `const raw = globalThis.queueMicrotask; globalThis.queueMicrotask = function (fn) { raw(fn); };
      globalThis.queueMicrotask.call(globalThis, done);`,
    ],
    ['a function that calls itself on its own result', 'let node = globalThis.app; node = node.next.call(node);'],
    ['a function that is its own result', 'let next = () => next(); next = next().call(client); use(next);'],
    ['a value that is made once under a symbol', "use((globalThis[Symbol.for('app')] ??= { count: 0 }).count);"],
    ['the same in older syntax', "let g, k; use((g = globalThis)[(k = Symbol.for('app'))] ?? (g[k] = { count: 0 }));"],
    ['a key that is a symbol', "const key = Symbol.for('app'); use(globalThis[key], globalThis[Symbol.toStringTag]);"],
    ['a key that starts like no global of a group', 'use(globalThis[`__app_${name()}`]);'],
    ['a name that is written', 'globalThis[name()] = 1; delete globalThis[name()];'],
    ['`hasOwnProperty` of an empty object', "const has = {}.hasOwnProperty; use(has.call(globalThis, 'app'));"],
    [
      'a property that has the name `window` in another object',
      `const sizes = { window: size(), addEventListener() { use(this.app); } };
      globalThis.window.addEventListener('resize', sizes.addEventListener); use(globalThis.window.fetch);`,
    ],
    [
      'a class in older syntax that is made from it',
      'globalThis.Client = function () { this.a = 1; }; const g = globalThis; use(new globalThis.Client(), new g.Client());',
    ],
    [
      'a method of the bundle that does not read `this`',
      'const g = globalThis; g.load = function () { return 1; }; use(g.load());',
    ],
    [
      '`arguments` of another function, and a count of them',
      'function load(g) { g.app = function () { use(arguments[0]); }; if (arguments.length) use(g.app); } load(globalThis);',
    ],
    [
      'values that are no functions, under an unknown name',
      'globalThis[name()] = { a: 1 }; globalThis[name()] = [1]; globalThis[name()] = new Map();',
    ],
    [
      'a value under a symbol or a name in a parameter, that is not called on it',
      `const key = Symbol.for('app'); globalThis[key] = make();
      function add(g, name, value) { Object.defineProperty(g, name, { value }); g[name] = value; }
      add(globalThis, 'app', make()); add(globalThis, 'other', make()); use(globalThis.app);`,
    ],
    ['a promise of something else', 'const find = async () => globalThis.app; find().then((g) => g.fetch("/"));'],
    [
      'a getter that does not read `this`',
      "Object.defineProperty(globalThis, 'app', { configurable: true, get: () => client });",
    ],
    [
      'a question whether a text can run',
      'try { const F = Function; new F(""); } catch {} use(client instanceof Function);',
    ],
    ['another object', 'function load(g) { return g.fetch("/"); } use(load(client));'],
  ])('counts nothing for %s', (_, code) => {
    expect(groups(code)).toEqual([]);
  });
});
