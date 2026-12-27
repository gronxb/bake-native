// A library asks "does this platform have it?" by trying it: `try { new ReadableStream() … } catch { return false }`.
// The missing global throws a ReferenceError there, and the catch turns it into the answer "no".
import assert from 'node:assert/strict';
import { parseAst } from 'vite';
import { describe, test } from 'vitest';
import { globalIssues } from '../src/index.ts';

const subjects = (code: string) => globalIssues(parseAst(code), 'react').map((i: any) => i.subject);

describe('a global that is tried inside try and catch', () => {
  test.each(['catch', 'catch (e)'])('is a question when the catch answers without the error: %s', (clause) => {
    const code = `export const has = () => { try { new ReadableStream(); return true; } ${clause} { return false; } };`;
    assert.deepEqual(subjects(code), []);
  });

  test.each([
    ['the catch throws again', 'export const f = () => { try { new ReadableStream(); } catch (e) { throw e; } };'],
    ['the catch reads the error', 'export const f = () => { try { new ReadableStream(); } catch (e) { return e; } };'],
    [
      'it is read after the try',
      'export const f = () => { try { g(); } catch {} return new ReadableStream(); }; const g = () => {};',
    ],
    ['there is no catch', 'let n = 0; export const f = () => { try { new ReadableStream(); } finally { n++; } };'],
    ['a function made in the try runs later', 'export let f; try { f = () => new ReadableStream(); } catch {}'],
    ['a method that nobody calls', 'export const o = { a: 1, never() { return new ReadableStream(); } };'],
  ])('is refused when %s', (_, code) => {
    assert.deepEqual(subjects(code), ['ReadableStream']);
  });
});
