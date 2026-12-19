import assert from 'node:assert/strict';
import { test } from 'vitest';
import { bindings, componentValue, namespaceScope, reference } from './jsx-bindings.ts';
import { parseSync } from 'bake-native/compiler';

test('a constant alias retains its defining scope while function parameters shadow imports', () => {
  const { program } = parseSync(
    'app.tsx',
    `
    import * as P from 'parts';
    const Alias = P;
    function App(P) {return <P.Root><Alias.Root/></P.Root>}
  `,
  );
  const scope = bindings(program);
  const jsx = program.body.at(-1).body.body[0].argument;
  assert.equal(reference(jsx.openingElement.name, scope), undefined);
  assert.deepEqual(reference(jsx.children[0].openingElement.name, scope), { module: 'parts', name: 'Root' });
});

test('only known component factories and static namespace members qualify', async () => {
  const source =
    "import {memo as wrap} from 'react'; import {Switch} from 'ui'; const A = wrap(() => null), B = unknown(), C = Switch[key], D = Switch['Root'];";
  const prepared = await namespaceScope('app.tsx', source, async (_file, _module, name, key) =>
    name === 'Switch' && key === 'Root' ? { module: 'parts', name: 'Root' } : undefined,
  );
  const { index } = prepared!;
  assert.equal(componentValue(index.values.get('A'), index), true);
  assert.equal(componentValue(index.values.get('B'), index), false);
  assert.equal(reference(index.values.get('C'), index), undefined);
  assert.deepEqual(reference(index.values.get('D'), index), { module: 'parts', name: 'Root' });
});
