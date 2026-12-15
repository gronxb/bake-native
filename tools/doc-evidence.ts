// What every public docs page owes its reader before the first example: where the feature runs, and
// what it looks like when it works. Pure rules shared by the page gate (tools/doc-page.ts) and the
// category audit (tools/doc-category.ts); neither reads a file here.

/** Pages that document no feature: a framework comparison, a fault list, a term list, the support matrix itself. */
export const NO_FEATURE_PAGES: ReadonlySet<string> = new Set([
  'concepts/comparison',
  'guides/troubleshooting',
  'reference/glossary',
  'reference/support',
]);

/** Sidebar categories where every page documents something a reader sees or touches. */
export const DEMO_CATEGORIES: ReadonlySet<string> = new Set(['Built-in APIs', 'Universal UI components']);

/** `docs/content/docs/reference/ui-sheet.mdx` → `reference/ui-sheet`; null for a file outside the public docs. */
export function publicSlug(file: string): string | null {
  const match = /(?:^|[\\/])docs[\\/]content[\\/]docs[\\/](.+)\.mdx$/i.exec(file);
  return match ? match[1].replace(/\\/g, '/') : null;
}

/** The sidebar category of a page, read from the root `meta.json` page list (`---[Icon]Name---` separators). */
export function sidebarCategory(pages: readonly string[], slug: string): string | null {
  let category: string | null = null;
  for (const entry of pages) {
    const separator = /^---(?:\[[^\]]+\])?(.+?)---$/.exec(entry);
    if (separator) category = separator[1].trim();
    else if (entry === slug || slug.startsWith(entry + '/')) return category;
  }
  return null;
}

/** Fenced code is not the page: a tag inside an example is not evidence. */
export const withoutCode = (text: string) => text.replace(/^[ \t]*(```+|~~~+)[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$/gm, '');

export const needsAvailability = (slug: string) => !NO_FEATURE_PAGES.has(slug);

/** A standalone `<Availability scope|module="…" />` line names the platforms and the version. */
export const hasAvailability = (prose: string) => /^<Availability (?:module|scope)="/m.test(prose);

export const needsDemo = (category: string | null) => category !== null && DEMO_CATEGORIES.has(category);

export interface Demos {
  /** Keys of `<TeaserVideo video="…">`: recordings of the page's example on a real host. */
  videos: string[];
  /** Names of `<…Motion />` components: animated explanations of what cannot be recorded. */
  motions: string[];
}

export function demos(prose: string): Demos {
  return {
    videos: Array.from(prose.matchAll(/<TeaserVideo\b[^>]*\bvideo="([^"]+)"/g), (match) => match[1]),
    motions: Array.from(prose.matchAll(/<([A-Z][A-Za-z0-9]*Motion)\b/g), (match) => match[1]),
  };
}

/** Files whose literal `key: { src: '…', poster: '…' }` entries `<TeaserVideo video="key">` can name. */
export const CLIP_SOURCES = ['docs/src/components/teaser-video.tsx', 'docs/src/components/demo-clips.ts'] as const;

/** The file that registers MDX components: a `<…Motion />` tag renders only when it is named there. */
export const MOTION_SOURCE = 'docs/src/components/mdx.tsx';

export interface Clip {
  src: string;
  poster: string;
}

/** Every recorded clip the docs can show, read from the text of CLIP_SOURCES. */
export function clipRegistry(sources: readonly string[]): Map<string, Clip> {
  const clips = new Map<string, Clip>();
  for (const source of sources)
    for (const [, key, src, poster] of source.matchAll(/\b([A-Za-z0-9_]+):\s*\{\s*src:\s*'([^']+)',\s*poster:\s*'([^']+)'/g))
      clips.set(key, { src, poster });
  return clips;
}

/** Every motion graphic an MDX page can use, read from the text of MOTION_SOURCE. */
export const motionRegistry = (mdxComponents: string): Set<string> =>
  new Set(Array.from(mdxComponents.matchAll(/\b([A-Z][A-Za-z0-9]*Motion)\b/g), (match) => match[1]));

export const DEMO_MESSAGE =
  'show this page’s example working: a recorded <TeaserVideo> of it on a real host, or a <…Motion /> graphic when it cannot be recorded';
export const AVAILABILITY_MESSAGE =
  'state where the feature runs: put <Availability scope="…" /> (platforms and version) before the first example';
