import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseAst } from 'vite';
import { nativeBundleUses } from './native-bundle.ts';

const HELPERS = 'function hasNative(path) {}\nfunction invoke(module, method) {}\n';

/** Whether every run-time `invoke` of the code may miss its module on a target. */
function excused(code: string): boolean {
  const lines = HELPERS.split('\n').length - 1;
  const uses = nativeBundleUses(
    parseAst(HELPERS + code),
    (offset) => ({ file: 'app.js', line: (HELPERS + code).slice(0, offset).split('\n').length }),
    ({ line }) => (line > lines ? undefined : line === 1 ? 'hasNative' : 'invoke'),
    ['Haptics'],
  ).filter((use) => use.module === 'Haptics' && !use.probe);
  assert.ok(uses.length, 'the bundle still counts as one that can call the module');
  return uses.every((use) => use.optional);
}

test.each([
  ['early return', "function f(a, b) { if (!hasNative(a + '.' + b)) return; return invoke(a, b); }"],
  [
    'early return with a block and a try',
    "function f(a, b, ...c) { if (!hasNative(a + '.' + b)) { return; } try { return invoke(a, b, ...c); } catch (e) {} }",
  ],
  ['template', 'const f = (a, b) => { if (!hasNative(`${a}.${b}`)) return; invoke(a, b); };'],
  ['template with text joined to it', 'const f = (a, b) => hasNative(`${a}.` + b) && invoke(a, b);'],
  ['if', "function f(a, b) { if (hasNative(a + '.' + b)) invoke(a, b); }"],
  ['conditional', "const f = (a, b) => (hasNative(a + '.' + b) ? invoke(a, b) : undefined);"],
  ['or in an early return', "function f(a, b, off) { if (off || !hasNative(a + '.' + b)) return; invoke(a, b); }"],
  ['constants', "const [a, b] = globalThis.names; if (hasNative(a + '.' + b)) invoke(a, b);"],
  ['loop constant', "for (const [a, b] of globalThis.names) if (hasNative(a + '.' + b)) invoke(a, b);"],
  [
    'callback of the checked function',
    "function f(a, b) { if (!hasNative(a + '.' + b)) return; return () => invoke(a, b); }",
  ],
  [
    'a name written in another scope',
    "function f(a, b) { if (!hasNative(a + '.' + b)) return; invoke(a, b); } function g(a) { a = 1; }",
  ],
])('a checked call may miss its module: %s', (_, code) => {
  assert.equal(excused(code), true);
});

test.each([
  ['no check', 'function f(a, b) { invoke(a, b); }'],
  ['check without return', "function f(a, b) { if (!hasNative(a + '.' + b)) globalThis.log(a); invoke(a, b); }"],
  ['check after the call', "function f(a, b) { invoke(a, b); if (!hasNative(a + '.' + b)) return; }"],
  ['call where the check failed', "function f(a, b) { if (!hasNative(a + '.' + b)) invoke(a, b); }"],
  ['return where the check held', "function f(a, b) { if (hasNative(a + '.' + b)) return; invoke(a, b); }"],
  ['check beside another condition', "function f(a, b, x) { if (x && !hasNative(a + '.' + b)) return; invoke(a, b); }"],
  [
    'check in another function',
    "function ok(a, b) { if (!hasNative(a + '.' + b)) return; } function f(a, b) { ok(a, b); invoke(a, b); }",
  ],
  [
    'check in a callback',
    "function f(a, b) { [1].map(() => { if (!hasNative(a + '.' + b)) return; }); invoke(a, b); }",
  ],
  [
    'function that runs before the check',
    "function f(a, b) { g(); if (!hasNative(a + '.' + b)) return; function g() { invoke(a, b); } }",
  ],
  ['module assigned in between', "function f(a, b, c) { if (!hasNative(a + '.' + b)) return; a = c; invoke(a, b); }"],
  ['method assigned in between', "function f(a, b, c) { if (!hasNative(a + '.' + b)) return; [b] = c; invoke(a, b); }"],
  [
    'module assigned in a callback',
    "function f(a, b, on) { on(() => { a += 'x'; }); if (!hasNative(a + '.' + b)) return; invoke(a, b); }",
  ],
  [
    'module assigned by a loop',
    "function f(a, b, c) { if (!hasNative(a + '.' + b)) return; for (a of c) invoke(a, b); }",
  ],
  [
    'var',
    "function f(c) { for (var i = 0; i < 2; i++) { var a = c[i], b = 'x'; if (hasNative(a + '.' + b)) setTimeout(() => invoke(a, b)); } }",
  ],
  ['other module', "function f(a, b, c) { if (!hasNative(a + '.' + b)) return; invoke(c, b); }"],
  ['other method', "function f(a, b, c) { if (!hasNative(a + '.' + b)) return; invoke(a, c); }"],
  ['swapped names', "function f(a, b) { if (!hasNative(b + '.' + a)) return; invoke(a, b); }"],
  ['shadowed name', "function f(a, b, c) { if (!hasNative(a + '.' + b)) return; c.map((a) => invoke(a, b)); }"],
  [
    'name of an outer variable',
    "function f(a, b, c) { for (const a of c) { if (!hasNative(a + '.' + b)) return; } invoke(a, b); }",
  ],
  ['another separator', "function f(a, b) { if (!hasNative(a + '/' + b)) return; invoke(a, b); }"],
  ['more text', "function f(a, b) { if (!hasNative('My' + a + '.' + b)) return; invoke(a, b); }"],
  ['only the module', 'function f(a, b) { if (!hasNative(a)) return; invoke(a, b); }'],
  ['a property', "function f(o) { if (!hasNative(o.a + '.' + o.b)) return; invoke(o.a, o.b); }"],
  ['another hasNative', "function f(a, b, hasNative) { if (!hasNative(a + '.' + b)) return; invoke(a, b); }"],
  ['invoke as a value', "function f(a, b) { if (!hasNative(a + '.' + b)) return; const g = invoke; g(a, b); }"],
  ['native[a][b]', "function f(a, b) { if (!hasNative(a + '.' + b)) return; native[a][b](); }"],
  [
    'a second call without a check',
    "function f(a, b) { if (!hasNative(a + '.' + b)) return; invoke(a, b); } function g(a, b) { invoke(a, b); }",
  ],
])('an unproven call still needs its module: %s', (_, code) => {
  assert.equal(excused(code), false);
});
