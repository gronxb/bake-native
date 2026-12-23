// Cascade layers of the stylesheets a build adds to the app's own, on web and native: the control
// baseline and the primitives of the renderer (`bake-controls`, the first layer), and the ready-made
// parts (`bake-ui`, whose place the app names).
import { BASELINE_LAYER, gate, NATIVE_ONLY, PARTS_LAYER, WEB_ONLY } from './utils.ts';

/** The parts' layer while the web build has not settled the order: the app may use the real name. */
const UNSETTLED = 'bake-ui-unsettled';
const OURS = new Set([BASELINE_LAYER, UNSETTLED]);

/** A top-level layer where a stylesheet names it: null has no name. `always`: under no condition. */
interface NamedLayer {
  name: string | null;
  always: boolean;
}

/** The top-level layers of `nodes` in the order they are named, those of a nested block included. */
function namedLayers(nodes: any[], native: boolean, skip?: (node: any) => boolean, always = true): NamedLayer[] {
  const found: NamedLayer[] = [];
  const add = (params: string) => {
    for (const name of params.split(',')) {
      const top = name.trim().split('.')[0];
      if (!OURS.has(top)) found.push({ name: top || null, always });
    }
  };
  for (const node of nodes) {
    if (node.type !== 'atrule' || skip?.(node)) continue;
    if (node.name === 'layer') add(node.params);
    else if (node.name === 'import') {
      const layer = /\blayer\b(?:\(([^)]*)\))?/i.exec(node.params);
      if (layer) add(layer[1] ?? '');
    } else if (node.nodes) {
      const condition = node.name === 'supports' ? gate(node.params) : '';
      if (condition === (native ? WEB_ONLY : NATIVE_ONLY)) continue;
      const holds = condition === (native ? NATIVE_ONLY : WEB_ONLY);
      found.push(...namedLayers(node.nodes, native, skip, always && holds));
    }
  }
  return found;
}

/** The app's layers, and where it puts the ready-made parts. */
export interface PartsOrder {
  /** Whether the app has layers. */
  layered: boolean;
  /** Whether it names the parts' layer. */
  named: boolean;
  /** Its layers in their order. With `named`, up to the parts' layer: the ones before it. */
  names: string[];
  /** False when a layer without a name, or one under a condition, may come before the parts' layer. */
  certain: boolean;
}

function orderOf(layers: NamedLayer[]): PartsOrder {
  const names: string[] = [];
  let certain = true;
  const named = layers.some(({ name }) => name === PARTS_LAYER);
  for (const { name, always } of layers) {
    if (name !== null && names.includes(name)) continue;
    if (name === null || !always) certain = false;
    else {
      names.push(name);
      if (name === PARTS_LAYER) break;
    }
  }
  return { layered: layers.length > 0, named, names, certain };
}

/** The order of the layers of the app's own stylesheets, in the order they load. */
export const partsOrder = (postcss: any, sheets: string[], native = false): PartsOrder =>
  orderOf(
    sheets.flatMap((css) => (/@layer\b|@import\b/i.test(css) ? namedLayers(postcss.parse(css).nodes, native) : [])),
  );

/** The statement that puts our layers in their place: the parts right above our defaults, or where the
 *  app names them. The app's names before that place are repeated, so whichever stylesheet loads
 *  first, its order stays. */
const orderLine = ({ named, certain, names }: PartsOrder): string =>
  `@layer ${[BASELINE_LAYER, ...(named && certain ? names : [PARTS_LAYER])].join(', ')}`;

/**
 * Native: the default stylesheets sit in the lowest cascade layer and the ready-made parts in theirs
 * whenever the app declares `@layer` rules, matching Chromium's CSS Cascade Level 5 model without
 * specificity-boosting selector rewrites.
 */
export function wrapBaselineLayer(
  postcss: any,
  root: any,
  isBaseline: (node: any) => boolean,
  isParts: (node: any) => boolean = () => false,
): boolean {
  const order = orderOf(namedLayers(root.nodes, true, (node) => isBaseline(node) || isParts(node)));
  if (!order.layered) return false;
  let wrapped = false;
  for (const [name, own] of [
    [BASELINE_LAYER, isBaseline],
    [PARTS_LAYER, isParts],
  ] as const) {
    const nodes = root.nodes.filter((node: any) => own(node) && !(node.type === 'atrule' && node.name === 'layer'));
    if (!nodes.length) continue;
    wrapped = true;
    const first = nodes[0];
    const block = postcss.atRule({
      name: 'layer',
      params: name,
      nodes: [],
      raws: { before: first.raws?.before ?? '', between: ' ', after: '\n' },
    });
    first.before(block);
    for (const node of nodes) {
      node.remove();
      block.append(node);
    }
  }
  if (wrapped) root.prepend(postcss.parse(`${orderLine(order)};`).first);
  return true;
}

/** Web: one of our stylesheets in its layer, until `settleBaselineLayer`. */
export const inOwnLayer = (css: string, parts: boolean): string =>
  `@layer ${parts ? UNSETTLED : BASELINE_LAYER} {\n${css}\n}\n`;

/** `css` with the order of our layers on its first line: a stylesheet with layers may load before ours,
 *  and the first name decides the order. `@charset` must stay in front. */
function withLine(css: string, line: string): string {
  const charset = /^\uFEFF?@charset\s+"[^"]*"\s*;/i.exec(css)?.[0] ?? '';
  return `${charset}${line};${css.slice(charset.length)}`;
}

/** One of the app's stylesheets with our first layer named first. */
export const withBaselineFirst = (css: string): string => withLine(css, `@layer ${BASELINE_LAYER}`);

/** One of our stylesheets in its layer, for an app whose layers have `order`. */
export const settledLayer = (css: string, parts: boolean, order: PartsOrder): string =>
  withLine(`@layer ${parts ? PARTS_LAYER : BASELINE_LAYER} {\n${css}\n}\n`, orderLine(order));

/** The web build's stylesheets, the page's own first. Our stylesheets are written in layers of their own
 *  (`inOwnLayer`). With no layer of the app in any of the stylesheets they come out of them: such an app
 *  gets them as before. */
export function settleBaselineLayer(postcss: any, sheets: string[]): string[] {
  const order = partsOrder(postcss, sheets);
  const ours = (css: string) => css.includes(`@layer ${BASELINE_LAYER}`) || css.includes(UNSETTLED);
  if (order.layered)
    return sheets.map((css) =>
      ours(css) || usesCascadeLayers(postcss, css)
        ? withLine(css.replaceAll(UNSETTLED, PARTS_LAYER), orderLine(order))
        : css,
    );
  return sheets.map((css) => {
    if (!ours(css)) return css;
    const root = postcss.parse(css);
    root.walkAtRules('layer', (rule: any) => {
      rule.replaceWith(rule.nodes ?? []);
    });
    return root.toString();
  });
}

/** Whether `css` has a cascade layer besides ours: what keeps our stylesheets in their layers
 *  (settleBaselineLayer). `bake dev` asks it of each stylesheet the page loads. */
export const usesCascadeLayers = (postcss: any, css: string): boolean => partsOrder(postcss, [css]).layered;
