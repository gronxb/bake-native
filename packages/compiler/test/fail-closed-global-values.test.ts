// Code may reach a global through a variable that holds the global object. The bundle must then include that global, or
// the app finds nothing there: `new root.WebSocket()` failed when the app ran.
import { minifySync, parseAst } from 'vite';
import { describe, expect, test } from 'vitest';
import { globalIssues, globalUsage, scanBundleCapabilities } from '../src/fail-closed/globals.ts';

/** The text of node-fetch 2.7.0 `browser.js` (MIT), as the bundler hands it on: `global` is `globalThis`. */
const NODE_FETCH = `
var getGlobal = function () {
	if (typeof self !== 'undefined') { return self; }
	if (typeof window !== 'undefined') { return window; }
	if (typeof globalThis !== 'undefined') { return globalThis; }
	throw new Error('unable to locate global object');
}
var globalObject = getGlobal();
module.exports = exports = globalObject.fetch;
if (globalObject.fetch) {
	exports.default = globalObject.fetch.bind(globalObject);
}
exports.Headers = globalObject.Headers;
exports.Request = globalObject.Request;
exports.Response = globalObject.Response;`;

const minified = (code: string): string => minifySync('a.js', code, { module: true }).code;
/** Both scans must agree: `bake build` uses the first, an update in `bake dev` the second. */
const names = (code: string, canvas = false): string[] => {
  const program = parseAst(code);
  const found = [...scanBundleCapabilities([program], canvas).usage.names].sort();
  expect([...globalUsage([program], canvas).names].sort()).toEqual(found);
  return found;
};
const CHAIN = "typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : globalThis";

describe('a global read from a variable that may be the global object', () => {
  test.each<[string, string, string[]]>([
    ['node-fetch/browser.js', NODE_FETCH, ['Headers', 'Request', 'Response', 'fetch']],
    ['a chain of questions', `const g = ${CHAIN}; use(g.fetch);`, ['fetch']],
    ['a chain without a variable', `use((${CHAIN}).fetch);`, ['fetch']],
    ['`globalThis`', 'const g = globalThis; use(g.fetch);', ['fetch']],
    ['`||`', "const g = (typeof self === 'object' && self) || globalThis; use(g.fetch);", ['fetch']],
    ['`??`', 'const g = globalThis.self ?? globalThis; use(g.fetch);', ['fetch']],
    ['a declared function', `function get() { return ${CHAIN}; } const g = get(); use(g.fetch);`, ['fetch']],
    ['a function called on the spot', `const g = (() => { return ${CHAIN}; })(); use(g.fetch);`, ['fetch']],
    ["Function('return this')()", "const g = Function('return this')(); use(g.fetch);", ['fetch']],
    ["new Function('return this')()", "const g = new Function('return this')(); use(g.fetch);", ['fetch']],
    ['an argument', `(function (root) { use(root.fetch); })(${CHAIN});`, ['fetch']],
    ['an argument of `call`', `(function (root) { use(root.fetch); }).call({}, ${CHAIN});`, ['fetch']],
    ['a pattern', `const g = ${CHAIN}; const { fetch: f, Headers: H } = g; use(f, H);`, ['Headers', 'fetch']],
    ['a key in quotes', `const g = ${CHAIN}; use(g['fetch']);`, ['fetch']],
    ['an optional read', `const g = ${CHAIN}; use(g?.fetch);`, ['fetch']],
    ['a read in a function', `const g = ${CHAIN}; use(() => g.fetch('/'));`, ['fetch']],
    ['a variable with two values', `let g = ${CHAIN}; if (custom) g = client; use(g.fetch);`, ['fetch']],
    // The next two count too much: the scan does not know the order of the writes, and too little would break the app.
    ['a variable that is written again', `let g = ${CHAIN}; g = client; use(g.fetch);`, ['fetch']],
    ['a parameter that is written again', `(function (g) { g = client; use(g.fetch); })(${CHAIN});`, ['fetch']],
    ['crypto', `const g = ${CHAIN}; use(g.crypto);`, ['crypto']],
    ['WebSocket', `const g = ${CHAIN}; use(new g.WebSocket('ws://a'));`, ['WebSocket']],
    ['a dialog', `const g = ${CHAIN}; use(g.confirm('a'));`, ['confirm']],
  ])('counts %s', (_, code, expected) => {
    expect(names(code)).toEqual(expected);
    expect(names(minified(code))).toEqual(expected);
  });

  test.each([
    ['`self`, which native does not have', "if (typeof self !== 'undefined') { const g = self; use(g.fetch); }"],
    ['`window`, which native does not have', "typeof window !== 'undefined' && use(window.matchMedia);"],
    ['another object', 'const api = { fetch: 1 }; use(api.fetch);'],
    ['an object from elsewhere', 'const api = make(); use(api.fetch);'],
    ['a parameter named `self`', 'function run(self) { use(self.fetch); } run(client); run(other);'],
    ['a parameter named `window`, called at once', '(function (window) { use(window.fetch); })(client);'],
    ['a function that returns something else', 'function get() { return client; } use(get().fetch);'],
    ['what an inner function returns', 'function get() { use(() => globalThis); return client; } use(get().fetch);'],
    ['an inner variable of the same name', `const g = ${CHAIN}; use(g); { const g = client(); use(g.fetch); }`],
    ['another member of the global object', `const g = ${CHAIN}; use(g.app.fetch);`],
    ['a global that the app sets', `const g = ${CHAIN}; g.fetch = client;`],
    ['a computed name', `const g = ${CHAIN}; use(g[client]);`],
    ['a function that calls itself', 'function get() { return get(); } use(get().fetch);'],
  ])('leaves out %s', (_, code) => {
    expect(names(code)).toEqual([]);
    expect(names(minified(code))).toEqual([]);
  });

  // canvas.js sets `self` for the libraries that draw.
  test.each([
    ['a read from `self`', 'use(self.fetch);', ['fetch']],
    [
      'a variable that holds `self`',
      "if (typeof self !== 'undefined') { const g = self; use(new g.WebSocket(url)); }",
      ['WebSocket'],
    ],
    ['a parameter named `self`', 'function run(self) { use(self.fetch); } run(client); run(other);', []],
  ])('in an app with a canvas, %s', (_, code, expected) => {
    expect(names(code, true)).toEqual(expected);
    expect(names(minified(code), true)).toEqual(expected);
    expect(names(code)).toEqual([]);
  });

  test('adds no build error', () => {
    for (const plain of [NODE_FETCH, `const g = ${CHAIN}; use(g.Buffer, g.fetch);`])
      for (const code of [plain, minified(plain)]) {
        const errors = globalIssues(parseAst(code)).filter((e) => !['exports', 'module', 'use'].includes(e.subject));
        expect(errors, code).toEqual([]);
      }
  });
});
