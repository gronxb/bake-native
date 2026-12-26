import { withoutArticleBox } from './article-box.ts';
import { paintTree } from './cell.ts';
import { compareTrees, platformRolesFor } from './compare.ts';
import { exactGeometry } from './exact-geometry.ts';

/**
 * Judges the boxes of a stored cell again, as `cell.ts` judges a new one: the tree check on the edges
 * where the host paints them, the exact check on the raw rects of the dump.
 */
export function judgeStoredBoxes(
  tree: { nodes: any[] },
  web: { nodes: any[] },
  o: { scale: number; platform: string; fonts?: string[] },
) {
  tree = { ...tree, nodes: withoutArticleBox(tree.nodes, web.nodes) };
  const native = paintTree(tree, o.scale);
  return {
    native,
    tr: compareTrees(native, web, o),
    geometry: exactGeometry(tree.nodes, web.nodes, platformRolesFor(o.platform)),
  };
}
