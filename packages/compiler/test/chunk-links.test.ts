// `bake dev` keeps each module as a chunk. A call into another chunk is followed only where the text says which function
// runs. In every other case all globals count, so a mistake costs size and never a global.
import { parseAst } from 'vite';
import { describe, expect, test } from 'vitest';
import { ChunkLinks } from '../src/fail-closed/chunk-links.ts';
import { scanBundleCapabilities } from '../src/fail-closed/globals.ts';

type Files = Record<string, string>;

const scan = (files: Files, names = Object.keys(files)) => {
  const { usage } = scanBundleCapabilities(
    Object.values(files).map((code) => parseAst(code)),
    false,
    names,
  );
  return usage.everything ? 'ALL' : [...usage.bundles];
};

const CALL = 'const b = require("./b.js"); b.f(globalThis);';
const CRYPTO = 'function f(g) { return g.crypto.x; } exports.f = f;';

describe('a call into another chunk', () => {
  test.each<[string, Files, string[]]>([
    ['reads what the function reads', { 'a.js': CALL, 'b.js': CRYPTO }, ['webCrypto']],
    ['reads nothing', { 'a.js': CALL, 'b.js': 'exports.f = (g) => { g.own = 1; };' }, []],
    [
      'goes to the chunk of the path, from the folder of the caller',
      {
        'x/a.js': 'const b = require("../y/b.js"); b.f(globalThis);',
        'x/b.js': 'exports.f = (g) => g.matchMedia("x").y;',
        'y/b.js': CRYPTO,
      },
      ['webCrypto'],
    ],
    [
      'follows the own function of two chunks that give the same export',
      {
        'a.js': `${CALL} const c = require("./c.js"); c.f({});`,
        'b.js': CRYPTO,
        'c.js': 'exports.f = (g) => g.matchMedia("x").y;',
      },
      ['webCrypto'],
    ],
    [
      'takes both functions of an export that is assigned twice',
      { 'a.js': CALL, 'b.js': `${CRYPTO} exports.f = (g) => g.matchMedia("x").y;` },
      ['webCrypto', 'matchMedia'],
    ],
    [
      'is known in a chunk that also has a getter for another export',
      {
        'a.js': CALL,
        'b.js': `Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" }); Object.defineProperty(exports, "h", { get: () => 1 }); ${CRYPTO}`,
      },
      ['webCrypto'],
    ],
    [
      'is known beside methods that hand on their own `this`',
      {
        'a.js': CALL,
        'b.js': `${CRYPTO} const o = { h() { own(this); } }; class C { h() { own(this); } } C.prototype.k = function () { own(this); };`,
      },
      ['webCrypto'],
    ],
    [
      'is known in two chunks that require each other',
      { 'a.js': `${CALL} exports.h = 1;`, 'b.js': `const a = require("./a.js"); a.h; ${CRYPTO}` },
      ['webCrypto'],
    ],
  ])('%s', (_, files, expected) => {
    expect([...scan(files)].sort()).toEqual([...expected].sort());
  });

  test.each<[string, Files]>([
    ['a path that is no chunk', { 'a.js': 'const b = require("./c.js"); b.f(globalThis);', 'b.js': CRYPTO }],
    ['a path without its ending', { 'a.js': 'const b = require("./b"); b.f(globalThis);', 'b.js': CRYPTO }],
    ['a path above all chunks', { 'a.js': 'const b = require("../b.js"); b.f(globalThis);', 'b.js': CRYPTO }],
    ['the name of a package', { 'a.js': 'const b = require("b.js"); b.f(globalThis);', 'b.js': CRYPTO }],
    ['a path in a variable', { 'a.js': 'const b = require("./" + name); b.f(globalThis);', 'b.js': CRYPTO }],
    ['a `require` of the bundle', { 'a.js': `function require() { return own; } ${CALL}`, 'b.js': CRYPTO }],
    [
      'a name that is written again',
      { 'a.js': `let b = require("./b.js"); b = own; b.f(globalThis);`, 'b.js': CRYPTO },
    ],
    [
      'an export under a key in a variable',
      { 'a.js': 'const b = require("./b.js"); b[name](globalThis);', 'b.js': CRYPTO },
    ],
    ['an export that is not there', { 'a.js': CALL, 'b.js': 'exports.h = 1;' }],
    ['a second value that is unknown', { 'a.js': CALL, 'b.js': `${CRYPTO} exports.f = own;` }],
    ['a getter', { 'a.js': CALL, 'b.js': 'Object.defineProperty(exports, "f", { get: () => own });' }],
    [
      'a getter over a function',
      { 'a.js': CALL, 'b.js': `${CRYPTO} Object.defineProperty(exports, "f", { get: () => own });` },
    ],
    [
      'another chunk that writes it through a second name',
      { 'a.js': CALL, 'b.js': CRYPTO, 'c.js': `const b = require("./b.js"); const c = b; c.f = own;` },
    ],
    [
      'another chunk that writes it through a list',
      { 'a.js': CALL, 'b.js': CRYPTO, 'c.js': `const b = require("./b.js"); [b.f] = [own];` },
    ],
    [
      'another chunk that writes it through a default in a list',
      { 'a.js': CALL, 'b.js': CRYPTO, 'c.js': `const b = require("./b.js"); [b.f = 1] = [own];` },
    ],
    [
      'another chunk that writes it through the rest of a list',
      { 'a.js': CALL, 'b.js': CRYPTO, 'c.js': `const b = require("./b.js"); [...b.f] = own;` },
    ],
    [
      'another chunk that writes it through an object',
      { 'a.js': CALL, 'b.js': CRYPTO, 'c.js': `const b = require("./b.js"); ({ x: b.f } = own);` },
    ],
    [
      'another chunk that writes it through the rest of an object',
      { 'a.js': CALL, 'b.js': CRYPTO, 'c.js': `const b = require("./b.js"); ({ ...b.f } = own);` },
    ],
    [
      'another chunk that writes it in a loop',
      { 'a.js': CALL, 'b.js': CRYPTO, 'c.js': `const b = require("./b.js"); for (b.f of list);` },
    ],
    [
      'another chunk that writes it in a loop over keys',
      { 'a.js': CALL, 'b.js': CRYPTO, 'c.js': `const b = require("./b.js"); for (b.f in list);` },
    ],
    [
      'another chunk that takes the exports apart',
      { 'a.js': CALL, 'b.js': CRYPTO, 'c.js': `const b = require("./b.js"); const { h, ...rest } = b; own(rest);` },
    ],
    ['its own write through a list', { 'a.js': CALL, 'b.js': `${CRYPTO} [exports.f] = [own];` }],
    ['its own write in a loop', { 'a.js': CALL, 'b.js': `${CRYPTO} for (exports.f of list);` }],
    ['`this` of the chunk', { 'a.js': CALL, 'b.js': `${CRYPTO} this.f = own;` }],
    [
      '`this` of the chunk in an arrow function',
      { 'a.js': CALL, 'b.js': `${CRYPTO} const set = () => { this.f = own; }; set();` },
    ],
    ['`this` of the chunk that is handed on', { 'a.js': CALL, 'b.js': `${CRYPTO} own(this);` }],
    [
      '`this` in an exported function',
      { 'a.js': CALL, 'b.js': `${CRYPTO} exports.set = function () { this.f = own; };` },
    ],
    [
      '`this` in an exported function, in a list',
      { 'a.js': CALL, 'b.js': `${CRYPTO} exports.set = function () { [this.f] = [own]; };` },
    ],
    [
      '`this` with a computed key in an exported function',
      { 'a.js': CALL, 'b.js': `${CRYPTO} exports.set = function (key) { this[key] = own; };` },
    ],
    [
      '`this` in a second name in an exported function',
      { 'a.js': CALL, 'b.js': `${CRYPTO} exports.set = function () { const self = this; self.f = own; };` },
    ],
    [
      '`this` that a function declaration hands on',
      { 'a.js': CALL, 'b.js': `${CRYPTO} function set() { own(this); } exports.set = set;` },
    ],
    [
      'an export that only `this` of an exported function gives',
      {
        'a.js': `const b = require("./b.js"); b.f(1); b.h(globalThis);`,
        'b.js': `exports.f = function (g) { this.h = own; };`,
      },
    ],
    ['a computed key', { 'a.js': CALL, 'b.js': `${CRYPTO} exports[name] = own;` }],
    ['`module.exports`', { 'a.js': CALL, 'b.js': `${CRYPTO} module.exports = own;` }],
    ['`exports` that is handed on', { 'a.js': CALL, 'b.js': `${CRYPTO} own(exports);` }],
    [
      'another chunk that writes the export',
      { 'a.js': CALL, 'b.js': CRYPTO, 'c.js': 'const b = require("./b.js"); b.f = own;' },
    ],
    ['another chunk that hands the exports on', { 'a.js': CALL, 'b.js': CRYPTO, 'c.js': 'own(require("./b.js"));' }],
    [
      'an export of a third chunk',
      { 'a.js': CALL, 'b.js': 'const c = require("./c.js"); exports.f = c.f;', 'c.js': CRYPTO },
    ],
    [
      'two chunks that give each other the export',
      {
        'a.js': CALL,
        'b.js': 'const c = require("./c.js"); exports.f = c.f;',
        'c.js': 'const b = require("./b.js"); exports.f = b.f;',
      },
    ],
  ])('counts every global for %s', (_, files) => {
    expect(scan(files)).toBe('ALL');
  });

  test('counts every global without the file names, or with two chunks of one name', () => {
    expect(scan({ 'a.js': CALL, 'b.js': CRYPTO }, [])).toBe('ALL');
    expect(scan({ 'a.js': CALL, 'b.js': CRYPTO, c: CRYPTO }, ['a.js', 'b.js', 'b.js'])).toBe('ALL');
  });
});

test('one chunk, such as a release bundle, has no links', () => {
  const program = parseAst(CALL);
  const links = new ChunkLinks([program], ['b.js'], () => true);
  expect(links.valuesOf((program.body[0] as any).declarations[0].init, 'f')).toBeUndefined();
});
