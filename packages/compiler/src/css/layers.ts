// Cascade layer and @property lowering for native targets, plus web baseline layer helpers.
import { BASELINE_LAYER, splitTop } from './utils.ts';

// One id selector per layer rank: `:not(#_#_)` always matches (no element has the id) and adds
// two ids to the specificity, so a later layer wins over an earlier one whatever its selectors.
const BOOST_ID = '#_';

/** `selector` with `boost` inserted after its last compound, before a pseudo-element. */
export function boosted(selector: string, boostText: string): string {
  const s = selector.replace(/\s+$/, '');
  let depth = 0,
    at = s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') i++;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (depth === 0 && /[\s>+~]/.test(c)) at = s.length;
    else if (
      depth === 0 &&
      c === ':' &&
      at === s.length &&
      (s[i + 1] === ':' || /^:(?:before|after|first-line|first-letter)\b/i.test(s.slice(i)))
    )
      at = i;
  }
  return s.slice(0, at) + boostText + s.slice(at) + selector.slice(s.length);
}

const boost = (rank: number): string => (rank > 0 ? `:not(${BOOST_ID.repeat(rank)})` : '');

/** `@property` -> its initial value on every element (`inherits: false`) or on the root. Returns
 *  the rules it wrote: they are the lowest in the cascade, below every layer. */
export function lowerProperties(postcss: any, root: any): Set<any> {
  const every: { prop: string; value: string }[] = [],
    inherited: { prop: string; value: string }[] = [];
  root.walkAtRules('property', (rule: any) => {
    const field = (name: string): string | undefined =>
      rule.nodes?.find((n: any) => n.type === 'decl' && n.prop === name)?.value.trim();
    const initial = field('initial-value');
    const inherits = field('inherits') === 'true';
    // Without an initial value the property is unset on every element that does not declare it.
    if (/^--[\w-]+$/.test(rule.params.trim()) && (initial !== undefined || !inherits)) {
      (inherits ? inherited : every).push({ prop: rule.params.trim(), value: initial ?? 'initial' });
    }
    rule.remove();
  });
  const written = new Set<any>();
  const add = (selector: string, declarations: { prop: string; value: string }[]): void => {
    if (!declarations.length) return;
    const rule = postcss.rule({ selector, raws: { before: '', between: ' ', after: ' ', semicolon: true } });
    for (const d of declarations) rule.append(postcss.decl({ ...d, raws: { before: ' ', between: ': ' } }));
    root.prepend(rule);
    written.add(rule);
  };
  add(':root', inherited);
  add('*, ::before, ::after, ::backdrop, ::placeholder', every);
  return written;
}

interface LayerNode {
  children: Map<string, LayerNode>;
  rank?: number;
}

/** Unwraps `@layer` in place. The cascade order between layers becomes specificity: a rule of the
 *  n-th layer gets n more id selectors, unlayered rules one more than the last layer, and the
 *  control baseline none. `!important` declarations are ranked the other way round, as in the cascade. */
export function lowerLayers(root: any, isBaseline: (rule: any) => boolean, initial: Set<any>): boolean {
  // Layers in the order the cascade ranks them: a layer's own rules after its sublayers.
  const tree: LayerNode = { children: new Map() };
  const declare = (parent: LayerNode, name: string): LayerNode => {
    let node = parent;
    for (const segment of name.split('.')) {
      if (!node.children.has(segment)) node.children.set(segment, { children: new Map() });
      node = node.children.get(segment)!;
    }
    return node;
  };
  const owner = new Map<any, LayerNode>(); // @layer block -> its layer
  let anonymous = 0;
  function collect(container: any, parent: LayerNode): void {
    container.each((node: any) => {
      if (node.type !== 'atrule') return;
      if (node.name === 'layer') {
        if (!node.nodes) {
          for (const name of splitTop(node.params, ',')) declare(parent, name.trim());
          return;
        }
        const layer = declare(parent, node.params.trim() || `\0${anonymous++}`);
        owner.set(node, layer);
        collect(node, layer);
      } else if (node.nodes && !/keyframes$/i.test(node.name)) collect(node, parent);
    });
  }
  collect(root, tree);
  if (!owner.size) {
    root.walkAtRules('layer', (rule: any) => rule.remove());
    return false;
  }
  let ranks = 0;
  (function rank(node: LayerNode): void {
    for (const child of node.children.values()) {
      rank(child);
      child.rank = ++ranks;
    }
  })(tree);
  const unlayered = ranks + 1;
  const rankOf = (rule: any): number => {
    for (let node = rule.parent; node; node = node.parent) if (owner.has(node)) return owner.get(node)!.rank!;
    return isBaseline(rule) ? 0 : unlayered;
  };
  const split = new Set<any>();
  root.walkRules((rule: any) => {
    if (initial.has(rule) || split.has(rule)) return;
    // Nested rules and keyframe steps take no boost of their own.
    for (let node = rule.parent; node; node = node.parent) {
      if (node.type === 'rule' || (node.type === 'atrule' && /keyframes$/i.test(node.name))) return;
    }
    const rank = rankOf(rule);
    const with_ = (n: number): string =>
      splitTop(rule.selector, ',')
        .map((s) => boosted(s, boost(n)))
        .join(',');
    const important = rule.nodes.filter((n: any) => n.type === 'decl' && n.important);
    const rest = rule.nodes.some((n: any) => n.type !== 'comment' && !important.includes(n));
    if (important.length && rest) {
      const clone = rule.cloneAfter({ nodes: [], selector: with_(unlayered - rank) });
      for (const decl of important) clone.append(decl);
      split.add(clone);
    }
    rule.selector = with_(important.length && !rest ? unlayered - rank : rank);
  });
  root.walkAtRules('layer', (rule: any) => {
    if (rule.nodes) rule.replaceWith(rule.nodes);
    else rule.remove();
  });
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

/** The web build's stylesheet. The control baseline is written in a layer of its own, the first
 *  one, so an app's layered rules override it as its unlayered rules do. With no other layer in
 *  the stylesheet the baseline comes out of its layer: such an app gets it as before. */
export function settleBaselineLayer(postcss: any, css: string): string {
  if (!css.includes(`@layer ${BASELINE_LAYER}`)) return css;
  const root = postcss.parse(css);
  if (layersIn(root)) return css;
  root.walkAtRules('layer', (rule: any) => {
    rule.replaceWith(rule.nodes ?? []);
  });
  return root.toString();
}

/** Whether `css` has a cascade layer besides the baseline's: what keeps the baseline in its layer
 *  (settleBaselineLayer). `bake dev` asks it of each stylesheet the page loads. */
export function usesCascadeLayers(postcss: any, css: string): boolean {
  return /@layer\b|@import\b/i.test(css) && layersIn(postcss.parse(css));
}
