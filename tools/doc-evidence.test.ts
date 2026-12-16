// The evidence rules of public docs (tools/doc-evidence.ts): every feature page states its platforms,
// and every page of a demo category shows its example working.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'vitest';
import {
  CLIP_SOURCES,
  DEMO_CATEGORIES,
  MOTION_SOURCE,
  NO_FEATURE_PAGES,
  clipRegistry,
  demos,
  hasAvailability,
  motionRegistry,
  needsAvailability,
  needsDemo,
  publicSlug,
  sidebarCategory,
  withoutCode,
} from './doc-evidence.ts';

const repo = new URL('../', import.meta.url);
const docs = new URL('docs/content/docs/', repo);
const source = (file: string) => readFileSync(new URL(file, repo), 'utf8');
const sidebar: string[] = JSON.parse(readFileSync(new URL('meta.json', docs), 'utf8')).pages;

test('a public path maps to its slug and anything else to null', () => {
  assert.equal(publicSlug('docs/content/docs/reference/ui-sheet.mdx'), 'reference/ui-sheet');
  assert.equal(publicSlug('/repo/docs/content/docs/index.mdx'), 'index');
  assert.equal(publicSlug('docs\\content\\docs\\guides\\ui.mdx'), 'guides/ui');
  assert.equal(publicSlug('docs/design/one-page.md'), null);
});

test('the sidebar names the category of a page, including pages inside a folder entry', () => {
  const pages = ['---[Rocket]Get Started---', 'index', '---[Blocks]Modules---', 'modules', '---Reference---', 'reference/cli'];
  assert.equal(sidebarCategory(pages, 'index'), 'Get Started');
  assert.equal(sidebarCategory(pages, 'modules/device'), 'Modules');
  assert.equal(sidebarCategory(pages, 'reference/cli'), 'Reference');
  assert.equal(sidebarCategory(pages, 'reference/client'), null);
});

test('only a standalone Availability line outside code counts', () => {
  assert.equal(hasAvailability('<Availability scope="core" />\n\nText.'), true);
  assert.equal(hasAvailability('<Availability module="location" />'), true);
  assert.equal(hasAvailability('Use `<Availability scope="core" />` here.'), false);
  assert.equal(hasAvailability(withoutCode('```mdx\n<Availability scope="core" />\n```\n')), false);
  assert.equal(needsAvailability('reference/ui-sheet'), true);
  assert.equal(needsAvailability('reference/glossary'), false);
});

test('recordings and motion graphics are the two kinds of demo', () => {
  const page = '<TeaserVideo video="uiSheetIos" caption="iOS" />\n<HostEventsMotion />\n<Callout>Note</Callout>';
  assert.deepEqual(demos(page), { videos: ['uiSheetIos'], motions: ['HostEventsMotion'] });
  assert.deepEqual(demos('<StartupOrderDiagram />\n![shot](/images/a.jpg)'), { videos: [], motions: [] });
  assert.deepEqual(demos(withoutCode('```mdx\n<TeaserVideo video="x" />\n```\n')), { videos: [], motions: [] });
  assert.equal(needsDemo('Universal UI components'), true);
  assert.equal(needsDemo('Reference'), false);
  assert.equal(needsDemo(null), false);
});

test('the exemptions and demo categories name pages and categories that exist', () => {
  for (const slug of NO_FEATURE_PAGES) assert.ok(existsSync(new URL(slug + '.mdx', docs)), slug);
  const categories = sidebar.flatMap((entry) => /^---(?:\[[^\]]+\])?(.+?)---$/.exec(entry)?.[1].trim() ?? []);
  for (const category of DEMO_CATEGORIES) assert.ok(categories.includes(category), category);
});

test('the clip registry reads literal entries from every source, and the motion registry reads names', () => {
  const clips = clipRegistry([
    "const videos = {\n  ...demoClips,\n  gallery: {\n    src: '/videos/a.mp4',\n    poster: '/images/a.jpg',\n    label: 'A',\n  },\n};",
    "export const demoClips = {\n  uiSheetIos: { src: '/videos/reference/b.mp4', poster: '/images/reference/b.jpg', label: 'B' },\n} as const;",
  ]);
  assert.deepEqual([...clips], [
    ['gallery', { src: '/videos/a.mp4', poster: '/images/a.jpg' }],
    ['uiSheetIos', { src: '/videos/reference/b.mp4', poster: '/images/reference/b.jpg' }],
  ]);
  assert.deepEqual(
    [...motionRegistry("import { HostEventsMotion } from './motion/host-events-motion';\n  HostEventsMotion,\n  LaunchDiagram,")],
    ['HostEventsMotion'],
  );
});

test('every public page states its platforms, and every demo-category page shows a demo that exists', () => {
  const walk = (dir: URL, prefix = ''): string[] =>
    (JSON.parse(readFileSync(new URL('meta.json', dir), 'utf8')).pages as string[]).flatMap((entry) => {
      if (entry.startsWith('---')) return [];
      const folder = new URL(entry + '/', dir);
      return existsSync(new URL('meta.json', folder)) ? walk(folder, prefix + entry + '/') : [prefix + entry];
    });
  const slugs = walk(docs);
  assert.ok(slugs.length > 60, String(slugs.length));
  const clips = clipRegistry(CLIP_SOURCES.map(source));
  const motions = motionRegistry(source(MOTION_SOURCE));
  for (const slug of slugs) {
    const prose = withoutCode(readFileSync(new URL(slug + '.mdx', docs), 'utf8'));
    if (needsAvailability(slug)) assert.ok(hasAvailability(prose), slug + ' has no <Availability />');
    const shown = demos(prose);
    for (const key of shown.videos) {
      const clip = clips.get(key);
      assert.ok(clip, slug + ' names the unknown clip ' + key);
      for (const file of [clip.src, clip.poster]) assert.ok(existsSync(new URL('docs/public' + file, repo)), slug + ': ' + file);
    }
    for (const name of shown.motions) assert.ok(motions.has(name), slug + ' uses the unregistered ' + name);
    if (needsDemo(sidebarCategory(sidebar, slug)))
      assert.ok(shown.videos.length + shown.motions.length > 0, slug + ' shows no demo');
  }
});
