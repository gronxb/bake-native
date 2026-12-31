import { parseAst } from 'vite';
import { describe, expect, test } from 'vitest';
import { singleWrites } from '../src/fail-closed/single-writes.ts';

/** The variables of all scopes that are written once, with the text they hold. */
const held = (code: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const values of singleWrites(parseAst(code)).writes.values())
    for (const [name, v] of values)
      out[name] = v.fromPattern ? `${v.object.name}.${v.property.name}` : code.slice(v.start, v.end);
  return out;
};

describe('singleWrites', () => {
  test.each([
    ['const', 'const a = x.y;', { a: 'x.y' }],
    ['var, as the bundle writes a const', 'var a = x.y;', { a: 'x.y' }],
    ['a write in a function', 'var a; function init() { a = x.y; }', { a: 'x.y' }],
    ['a pattern', 'const { y: a, z } = x;', { a: 'x.y', z: 'x.z' }],
    ['a name that an inner scope declares again', 'var a = x.y; function f(a) { a = 1; }', { a: 'x.y' }],
  ])('keeps %s', (_, code, expected) => {
    expect(held(code)).toEqual(expected);
  });

  test.each([
    ['a second write', 'var a = x.y; a = 1;'],
    ['a second write in a function', 'var a = x.y; function f() { a = 1; }'],
    ['a second write from a pattern', 'var a = x.y; [a] = [1];'],
    ['a write in the head of a loop', 'var a = x.y; for (a of []);'],
    ['a write that depends on the old value', 'var a; a ??= x.y;'],
    ['an update', 'var a = x.y; a++;'],
    ['a write whose value is used at once', 'var a; f(a = x.y);'],
    ['a pattern with a default', 'const { a = 1 } = x;'],
    ['the rest of a pattern', 'const { ...a } = x;'],
    ['a parameter', 'function f(a) {}'],
    ['a parameter with a default', 'function f(a = x.y) {}'],
    ['a caught error', 'try {} catch (a) {}'],
    ['a function of the same name', 'var a = x.y; function a() {}'],
    ['a variable that another module reads', 'const a = x.y; export { a };'],
    ['an exported variable', 'export const a = x.y;'],
  ])('leaves out %s', (_, code) => {
    expect(held(code)).not.toHaveProperty('a');
  });
});
