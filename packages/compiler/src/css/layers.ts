// Native and web cascade layer helpers for BakeNative's default stylesheets: the control baseline
// and the primitives of the renderer.
import { BASELINE_LAYER } from './utils.ts';

/**
 * Ensures the default stylesheets sit in the lowest native cascade layer (`@layer bake-controls`)
 * whenever the stylesheet declares `@layer` rules, matching Chromium's CSS Cascade Level 5 model
 * without specificity-boosting selector rewrites.
 */
export function wrapBaselineLayer(postcss: any, root: any, isBaseline: (node: any) => boolean): boolean {
  let hasLayer = false;
  root.walkAtRules('layer', () => {
    hasLayer = true;
    return false;
  });
  if (!hasLayer) return false;

  const baselineNodes = root.nodes.filter(
    (node: any) => isBaseline(node) && !(node.type === 'atrule' && node.name === 'layer'),
  );
  if (!baselineNodes.length) return true;

  const first = baselineNodes[0];
  const block = postcss.atRule({
    name: 'layer',
    params: BASELINE_LAYER,
    nodes: [],
    raws: { before: first.raws?.before ?? '', between: ' ', after: '\n' },
  });
  first.before(block);
  for (const node of baselineNodes) {
    node.remove();
    block.append(node);
  }
  const firstChild = root.first;
  if (
    !(
      firstChild?.type === 'atrule' &&
      firstChild.name === 'layer' &&
      !firstChild.nodes &&
      firstChild.params.trim().startsWith(BASELINE_LAYER)
    )
  ) {
    root.prepend(postcss.atRule({ name: 'layer', params: BASELINE_LAYER, raws: { before: '', afterName: ' ' } }));
  }
  return true;
}

/** Whether a parsed stylesheet has a cascade layer besides the baseline's. */
function layersIn(root: any): boolean {
  let layered = false;
  root.walkAtRules((rule: any) => {
    layered ||=
      (rule.name === 'layer' && rule.params.trim() !== BASELINE_LAYER) ||
      (rule.name === 'import' && /\blayer\b/i.test(rule.params));
  });
  return layered;
}

/** `css` with the baseline's layer named first, on its first line: a stylesheet with layers may load
 *  before the baseline, and the first name decides the order. `@charset` must stay in front. */
export function withBaselineFirst(css: string): string {
  const charset = /^\uFEFF?@charset\s+"[^"]*"\s*;/i.exec(css)?.[0] ?? '';
  return `${charset}@layer ${BASELINE_LAYER};${css.slice(charset.length)}`;
}

/** The web build's stylesheets. The defaults are written in a layer of their own, and it is the first
 *  one, so an app's layered rules override them as its unlayered rules do. With no other layer in
 *  any of the stylesheets the defaults come out of their layer: such an app gets them as before. */
export function settleBaselineLayer(postcss: any, sheets: string[]): string[] {
  const layered = sheets.map((css) => usesCascadeLayers(postcss, css));
  if (layered.includes(true)) return sheets.map((css, i) => (layered[i] ? withBaselineFirst(css) : css));
  return sheets.map((css) => {
    if (!css.includes(`@layer ${BASELINE_LAYER}`)) return css;
    const root = postcss.parse(css);
    root.walkAtRules('layer', (rule: any) => {
      rule.replaceWith(rule.nodes ?? []);
    });
    return root.toString();
  });
}

/** Whether `css` has a cascade layer besides the baseline's: what keeps the baseline in its layer
 *  (settleBaselineLayer). `bake dev` asks it of each stylesheet the page loads. */
export function usesCascadeLayers(postcss: any, css: string): boolean {
  return /@layer\b|@import\b/i.test(css) && layersIn(postcss.parse(css));
}
