// Rows that only Chromium's page has: a virtualized list keeps rows beyond its visible part, and the
// native list has fewer of them. Pure functions over the dumps, without a tolerance.
import { cutTo, shownPage, type DumpNode } from './page-view.ts';

/** The tag that the core's dump gives a `List`, and nothing else (`layout_dump_tag_and_role`). */
const LIST = 'div';

interface Tree<N> {
  nodes: N[];
  viewport?: number[];
  scroll?: number[];
}

export interface RowsOutside {
  path: string;
  /** Chromium's rows without a native one that do not touch the list's visible part. */
  outside: number;
}

/**
 * Chromium's nodes without the rows that native lacks and that no one can see: the parent is a native `List`,
 * and neither the row nor anything in it touches the part of the list that the screen shows (Chromium's box,
 * cut at its clipping ancestors and at the screen). A row that shows one px stays, and fails as missing; so
 * does a missing text in a row that native has, and a row that only native has.
 *
 * Limit: the dump has no content height of a list, so a wrong number of rows beyond the visible part is not
 * found here. The report names each list and the number.
 */
export function withoutRowsOutside<W extends DumpNode>(
  native: Tree<DumpNode & { tag?: string }>,
  web: Tree<W>,
): { nodes: W[]; lists: RowsOutside[] } {
  const known = new Set(native.nodes.map((n) => n.path));
  const page = shownPage(native, web);
  const outside = new Set<string>();
  const lists: RowsOutside[] = [];
  for (const { path } of native.nodes.filter((n) => n.tag === LIST)) {
    const list = web.nodes.find((w) => w.path === path);
    if (!list || !page) continue;
    const shown = [list.clip, list.clipRect, page].reduce<number[]>(
      (box, cut) => (cut ? cutTo(box, cut) : box),
      list.rect,
    );
    const seen = (w: DumpNode) =>
      cutTo(w.rect, shown)
        .slice(2)
        .every((size) => size > 0);
    const rows = web.nodes.filter(
      (w) => w.path.startsWith(`${path}/`) && /^\d+$/.test(w.path.slice(path.length + 1)) && !known.has(w.path),
    );
    const unseen = rows.filter((row) => !web.nodes.some((w) => `${w.path}/`.startsWith(`${row.path}/`) && seen(w)));
    for (const row of unseen) outside.add(row.path);
    if (unseen.length) lists.push({ path, outside: unseen.length });
  }
  if (!outside.size) return { nodes: web.nodes, lists };
  const isOutside = (path: string) => {
    for (let row = path; row; row = row.slice(0, Math.max(0, row.lastIndexOf('/')))) if (outside.has(row)) return true;
    return false;
  };
  return { nodes: web.nodes.filter((w) => !isOutside(w.path)), lists };
}
