import assert from 'node:assert/strict';
import { parseAst } from 'vite';
import { test } from 'vitest';
import { globalIssues } from '../src/index.ts';

const found = (code: string) =>
  globalIssues(parseAst(code))
    .filter((issue) => issue.id === 'regexp-flag')
    .map((issue) => [issue.subject, code.slice(issue.start).split(/[\n;]/)[0]]);

test.for([
  ['the constructor, as the bundler writes a literal', `const r = new RegExp("[\\\\p{L}--[a-z]]", "v");`, 'new RegExp'],
  ['a call', `const r = RegExp(source, 'gv');`, 'RegExp'],
  ['a global object member', `const r = new globalThis.RegExp(source, \`v\`);`, 'new globalThis.RegExp'],
  ['a function that runs later', `function f() { return new RegExp('a', 'v'); }`, 'new RegExp'],
  ['a function defined in a try block', `try { exports.f = () => new RegExp('a', 'v'); } catch {}`, 'new RegExp'],
  ['the catch block of a test', `try { g(); } catch { r = new RegExp('a', 'v'); }`, 'new RegExp'],
  ['the finally block of a test', `try { g(); } catch {} finally { r = new RegExp('a', 'v'); }`, 'new RegExp'],
  ['a try block without catch', `try { r = new RegExp('a', 'v'); } finally { g(); }`, 'new RegExp'],
] as const)('refuses the v flag in %s', ([, code, start]) => {
  const issues = found(code);
  assert.equal(issues.length, 1);
  assert.equal(issues[0][0], 'v');
  assert.ok(issues[0][1].startsWith(start), issues[0][1]);
});

test.for([
  ['every flag Hermes has', `new RegExp('a', 'dgimsuy');`],
  ['no flags', `new RegExp('a'); RegExp('v');`],
  ['flags the build cannot read', `new RegExp('a', flags); new RegExp('a', test ? 'v' : 'u');`],
  [
    'the test of a library whether the engine has it',
    `let ok = true; try { new RegExp('', 'v'); } catch { ok = false; }`,
  ],
  ['a branch only an engine with the flag runs', `if ('unicodeSets' in RegExp.prototype) r = new RegExp('a', 'v');`],
  ['a template branch this target does not have', `universalIf(false, () => new RegExp('a', 'v'), () => 1);`],
  ["the app's own RegExp", `class RegExp {} new RegExp('a', 'v');`],
])('accepts %s', ([, code]) => {
  assert.deepEqual(found(code), []);
});

test('says what the flag does and what to write', () => {
  const [issue] = globalIssues(parseAst(`new RegExp('a', 'v')`));
  assert.equal(
    issue.message,
    'the regular expression flag `v` is not supported on native targets: Hermes throws a SyntaxError when it creates the expression, and at the top of a module that stops the app from starting. Instead: use the `u` flag, and write a set operation such as `[\\p{L}--[a-z]]` as a lookahead: `(?![a-z])\\p{L}` (regexp-flag).',
  );
});
