// A finding about a global that a function hands on stands at the use. A comment at the read still allows it.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAst } from 'vite';
import { test } from 'vitest';
import { failClosed, prepareBundleCheck } from '../src/build-checks.ts';

const found = (code: string) => {
  const root = mkdtempSync(join(tmpdir(), 'bake-read-place-'));
  try {
    writeFileSync(join(root, 'app.js'), code);
    // Every line of the bundle is the same line of the source.
    const map = { version: 3, names: [], sources: ['../app.js'], mappings: 'AAAA;AACA;AACA' };
    const { errors } = prepareBundleCheck({ code, fileName: 'app.js', map }, root, 'android', parseAst);
    return failClosed(errors, root);
  } finally {
    rmSync(root, { recursive: true });
  }
};

test('a comment at the read or at the use allows the global', () => {
  const allow = '// bake-allow global-unknown';
  const read = 'const f = () => globalThis.fonts;';
  assert.deepEqual(
    found([read, 'f().add(1);'].join('\n')).map((e) => [e.line, e.id, e.readAt.line]),
    [[2, 'global-unknown', 1]],
  );
  assert.deepEqual(found([allow, read, 'f().add(1);'].join('\n')), []);
  assert.deepEqual(found([read, allow, 'f().add(1);'].join('\n')), []);
});
