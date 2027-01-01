import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import { availability } from '../docs/src/lib/availability.ts';
import { platformDocs } from '../docs/src/lib/platform-docs.ts';
import { UI_COMPONENTS } from '../packages/compiler/src/ui-scope.ts';
import registry from '../registry/r/index.json' with { type: 'json' };

test('catalog labels track the current registry release and Bake range', () => {
  for (const [module, item] of Object.entries(registry.modules)) {
    const label = availability({ module });
    const release = item.versions[item.latest as keyof typeof item.versions];
    assert.ok(label.version.startsWith(module + ' ' + item.latest + ' · Bake '));
    assert.ok(label.version.endsWith(release.bake.replace(/^>=/, '≥')));
    assert.ok(label.platforms.length);
  }
});

test('JSDoc narrows actual support even if the release includes a placeholder file', () => {
  assert.deepEqual(availability({ module: 'location' }).platforms, ['iOS 17+', 'Android', 'macOS 14+', 'Web']);
  assert.deepEqual(availability({ module: 'web-view' }).platforms, ['iOS', 'Android', 'Web (React)']);
  assert.deepEqual(availability({ module: 'secure-storage' }).platforms, ['iOS', 'Android', 'macOS', 'Windows']);
  assert.deepEqual(availability({ scope: 'renderer', targets: 'mac ios' }).platforms, ['iOS', 'macOS']);
});

test('support declarations are attached to the correct type and cannot be overridden in MDX', () => {
  const spec = "export type { Location } from './modules/location/Location.native';";
  const entry = '/** @platform ios 17+ */\n' + spec;
  assert.equal(platformDocs(entry).get('location')?.limits.get('ios'), '17+');
  assert.throws(() => platformDocs(entry + '\n' + entry), /duplicate/);
  assert.throws(() => platformDocs(entry.replace('{ Location }', '{ Other }')), /Invalid/);
  assert.throws(() => platformDocs(entry.replace('17+', 'foo')), /Invalid/);
  assert.throws(() => platformDocs(spec), /Missing/);
  assert.throws(() => availability({ module: 'unknown' }), /Unknown module/);
  assert.throws(() => availability({ module: 'haptics', targets: 'windows' }), /registry/);
  assert.throws(() => availability({ scope: 'renderer', targets: 'all' }), /Invalid target/);
});

test('Universal UI lists every component and public prop checked by the compiler', () => {
  const doc = readFileSync(new URL('../docs/content/docs/reference/universal-ui.mdx', import.meta.url), 'utf8');
  const topics = Array.from(doc.matchAll(/(?:\]\(|href=")\/docs\/reference\/(ui-[a-z-]+)[)"]/g), ([, slug]) =>
    readFileSync(new URL(`../docs/content/docs/reference/${slug}.mdx`, import.meta.url), 'utf8'),
  );
  for (const [name, { props }] of Object.entries(UI_COMPONENTS)) {
    // The card of `Picker` also stands for `Picker.Item`.
    assert.ok(doc.includes('`' + name + '`') || doc.includes(`<Card title="${name.split('.')[0]}"`), name);
    assert.ok(
      topics.some(
        (topic) =>
          topic.includes('`' + name + '`') && props.every((prop) => new RegExp('\\b' + prop + '\\b').test(topic)),
      ),
      `Missing a linked reference covering all props for ${name}`,
    );
  }
});
