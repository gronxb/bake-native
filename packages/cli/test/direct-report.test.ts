// bake aot --direct: which inline transform / opacity values can take the direct path.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { directSites } from '@bake-native/compiler';

const app = (body) => `import { signal$ } from 'octane/signals';\nexport function App() @{\n${body}\n}\n`;

test('a signal handle is a binding, any other dynamic value goes through the batch', () => {
  const sites = directSites(
    app(`
  const t$ = signal$(null);
  const rows = [];
  let dx = 0;
  <>
    <bake-container style={{ transform: t$, opacity: 0.5 }} />
    @for (const r of rows; key r.id) {
      <bake-container style={{ width: 4, transform: r.t$, opacity: r.o$ }} />
    }
    <bake-container style={{ transform: 'translateX(' + dx + 'px)', opacity: dx > 0 ? 1 : 0 }} />
    <Card style={{ transform: t$ }} />
  </>`),
  );
  assert.deepEqual(
    sites.map((s) => [s.prop, s.kind, s.value]),
    [
      ['transform', 'bound', 't$'],
      ['transform', 'bound', 'r.t$'],
      ['opacity', 'bound', 'r.o$'],
      ['transform', 'dynamic', "'translateX(' + dx + 'px)'"],
      ['opacity', 'dynamic', 'dx > 0 ? 1 : 0'],
    ],
  );
  assert.ok(
    sites.every((s) => s.element === 'bake-container'),
    'components are not host elements',
  );
});

test('literal values and other properties are not listed', () => {
  assert.deepEqual(directSites(app(`  <bake-container style={{ transform: 'none', opacity: 1, width: w$ }} />`)), []);
});

test('built-in views imported from @bake-native/octane are host elements', () => {
  const sites = directSites(`import { View as Box, Text } from '@bake-native/octane';
import * as Bake from '@bake-native/octane';
import { Card } from './card.tsrx';
export function App() @{
  <>
    <Box style={{ transform: t$ }} />
    <Text style={{ opacity: o$ }} />
    <Bake.Image style={{ transform: 'scale(' + s + ')' }} />
    <Card style={{ transform: t$ }} />
  </>
}
`);
  assert.deepEqual(
    sites.map((s) => [s.element, s.prop, s.kind]),
    [
      ['Box', 'transform', 'bound'],
      ['Text', 'opacity', 'bound'],
      ['Bake.Image', 'transform', 'dynamic'],
    ],
  );
});
