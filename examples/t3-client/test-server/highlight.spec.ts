import assert from 'node:assert/strict';
import { test } from 'node:test';
import { highlight } from '../src/state/highlight.ts';

const show = (code: string, language: string) =>
  highlight(code, language)
    .filter((token) => token.kind !== 'plain')
    .map((token) => `${token.kind}:${token.text}`);

test('finds the parts of code that get a colour', () => {
  assert.deepEqual(show("const a = go('x // y', 12); // end", 'ts'), [
    'keyword:const',
    'call:go',
    "string:'x // y'",
    'number:12',
    'comment:// end',
  ]);
  assert.deepEqual(show("select 'a' from t -- all", 'sql'), [
    'keyword:select',
    "string:'a'",
    'keyword:from',
    'comment:-- all',
  ]);
  assert.deepEqual(show('@@ -1 +1 @@\n-old\n+new\n same', 'diff'), [
    'mark:@@ -1 +1 @@\n',
    'removed:-old\n',
    'added:+new\n',
  ]);
});

test('never loses or changes a character, also in half-written code', () => {
  const code = 'const s = `a ${b} "c\' /* open\n한국어 #x -- y\\';
  for (const language of ['ts', 'py', 'sh', 'sql', 'rust', 'diff', 'unknown', ''])
    for (let end = 0; end <= code.length; end += 1)
      assert.equal(
        highlight(code.slice(0, end), language)
          .map((token) => token.text)
          .join(''),
        code.slice(0, end),
      );
});
