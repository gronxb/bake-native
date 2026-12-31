// The desktop view of `enriched-markdown` (registry/modules/enriched-markdown/render.tsx) has a box of its
// own between the outer one, which is the web's <article>, and the blocks. It keeps `gap` and `alignItems`
// of the caller's `style` away from the blocks, as `display: block` does on the web.
// Pure functions over the two dumps.

interface DumpNode {
  path: string;
  tag?: string;
  text?: string;
  rect: number[];
  paints?: string[];
  transformed?: boolean;
  clips?: boolean;
  opacity?: number;
}

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** Whether an <article> is around the element at `path` of the web page. */
export function insideArticle(path: string, web: ReadonlyMap<string, { tag: string }>) {
  for (let p = parentOf(path); p; p = parentOf(p)) if (web.get(p)?.tag === 'article') return true;
  return false;
}

/**
 * The native nodes without that box: what is in it moves up to the path that the web has for it.
 * Only a box that does nothing but hold them goes: the only child of the <article>, with its rect, that
 * paints, clips and fades nothing. A dump that does not say so about the box keeps it.
 */
export function withoutArticleBox<N extends DumpNode>(native: N[], web: { path: string; tag: string }[]): N[] {
  const tags = new Map(web.map((n) => [n.path, n.tag]));
  for (const { path } of web.filter((n) => n.tag === 'article')) {
    const outer = native.find((n) => n.path === path);
    const inside = native.filter((n) => parentOf(n.path) === path);
    const [box] = inside;
    const plain =
      outer?.tag === 'bake-container' &&
      inside.length === 1 &&
      box!.path === `${path}/0` &&
      box!.tag === 'bake-container' &&
      tags.get(box!.path) !== 'div' &&
      !box!.text &&
      box!.paints?.length === 0 &&
      box!.clips === false &&
      box!.opacity === 1 &&
      !box!.transformed &&
      box!.rect.every((v, i) => v === outer.rect[i]);
    if (!plain) continue;
    native = native
      .filter((n) => n !== box)
      .map((n) => (n.path.startsWith(`${path}/0/`) ? { ...n, path: `${path}/${n.path.slice(path.length + 3)}` } : n));
  }
  return native;
}
