import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseSync } from 'bake-native/compiler';
import { rootParams } from './source-bindings.ts';

test('root props follow named aliases through React.memo and keep source positions', () => {
  const text =
    "import { memo as wrap } from 'react';\nconst Screen = wrap(({ count = 0 }) => count);\nexport { Screen as App };";
  const { program } = parseSync('App.tsx', text);
  const result = rootParams(program, text, 'App.tsx');
  assert.deepEqual(result.params.keys, [{ name: 'count', hasDefault: true, start: text.indexOf('count') }]);
  assert.equal(result.location.line, 2);
});
