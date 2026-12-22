import assert from 'node:assert/strict';
import { createScope } from 'octane/signals';
import { test } from 'vitest';
import { lowerViews } from '../../compiler/lower-views.ts';
import { octaneStyle } from '../../src/style.js';

const scope = createScope({ scopeKey: 'binding' });
const style$ = scope.signal$(null, { width: 1 });

test('a value that contains itself is no signal', () => {
  const cyclic: any = {};
  cyclic.self = cyclic;
  assert.equal((octaneStyle({ top: cyclic, width: 1 }) as any).width, 1);
  assert.equal((octaneStyle([{ top: cyclic }, style$]) as any).get().width, 1);
});

test('Octane still has the style writer of its templates', async () => {
  const client: any = await import('octane/internal/client');
  assert.equal(
    typeof client.setStyle,
    'function',
    "octane/internal/client has no setStyle any more. src/web-style.js writes signals with it, because it keeps an element hidden that Suspense hides. Find what Octane's compiled templates call now and use that.",
  );
  assert.equal(client.setStyle.length, 3, 'setStyle(element, value, previous) has other parameters now');
});

test('a view stays a component where Octane would bind a signal wrongly', () => {
  const lowered = (style: string) => {
    const source = `import { View } from '@bake-native/octane';\nexport function A(p) @{ <View style={${style}}/> }`;
    return /<(div|bake-container)/.test(lowerViews(source, '/app/src/A.tsrx', 'web')?.code ?? '');
  };
  for (const style of [
    '{ opacity: a$ }',
    '{ borderRadius: a$, overflow: "hidden" }',
    '{ transform: p.transform }',
    '{ borderTopWidth: 1, borderRadius: a$ }',
  ])
    assert.equal(lowered(style), true, style);
  for (const style of [
    '{ borderRadius: a$, borderTopLeftRadius: 0 }',
    '{ overflow: "hidden", overflowY: p.y$ }',
    '{ opacity: a$, "opacity": 1 }',
    '{ transform: [{ scale: a$ }] }',
  ])
    assert.equal(lowered(style), false, style);
});
