import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'vitest';
import { components, title } from '../../../examples/react-shadcn-base/src/gallery/catalog.ts';

test('every generated Base UI module has one individually addressable gallery entry', () => {
  const source = new URL('../../../examples/react-shadcn-base/src/components/ui/', import.meta.url);
  const modules = readdirSync(source)
    .filter((file) => file.endsWith('.tsx') && !file.endsWith('.native.tsx'))
    .map((file) => file.replace(/(?:\.web)?\.tsx$/, ''));
  assert.deepEqual([...components].sort(), modules.sort());
  assert.equal(new Set(components.map(title)).size, modules.length);
});
