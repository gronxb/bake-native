import { encodePropsStyles, STYLE_KEY } from '@bake-native/core/host';

export interface ListLayoutNode {
  className: string;
  attrs: Map<string, string>;
  styles: Map<number, { value: number }>;
  children: ListLayoutNode[];
  parent: ListLayoutNode | null;
}

export interface PageListPreview {
  file: string;
  mockBn: {
    _root: ListLayoutNode;
    _stats: {
      stylesheets: string[];
    };
  };
}

export interface ListLayoutFinding {
  file: string;
  line: number;
  column: number;
  firstCommit: boolean;
  id: string;
  subject: string;
  message: string;
}

export type PostcssLoader = () => { parse(css: string): any };

let cachedGrid: number | undefined;
let cachedScroll: number | undefined;
const gridValue = () => (cachedGrid ??= encodePropsStyles({ style: { display: 'grid' } }).get(STYLE_KEY.display).value);
const scrollValue = () =>
  (cachedScroll ??= encodePropsStyles({ style: { overflowY: 'auto' } }).get(STYLE_KEY.overflowY).value);

// Only reason about unconditional class rules, including Octane's scoped .name.tsrx-… selectors.
// Leave contextual selectors and conditional styles to the host.
function classStyles(stylesheets: string[], postcss: PostcssLoader) {
  const rules: { classes: string[]; prop: string; value: string; priority: number }[] = [];
  for (const css of stylesheets) {
    if (!/\b(?:grid|overflow)\b/.test(css)) continue;
    const root = postcss().parse(css);
    for (const rule of root.nodes) {
      if (rule.type !== 'rule') continue;
      for (const selector of rule.selectors) {
        if (!/^(?:\.[\w-]+)+$/.test(selector)) continue;
        const classes = selector.slice(1).split('.');
        for (const decl of rule.nodes) {
          if (decl.type !== 'decl' || !['display', 'overflow', 'overflow-y'].includes(decl.prop)) continue;
          const prop = decl.prop === 'display' ? 'display' : 'overflowY';
          const value = decl.value.trim().split(/\s+/).pop();
          rules.push({ classes, prop, value, priority: classes.length + (decl.important ? 10000 : 0) });
        }
      }
    }
  }
  rules.sort((a, b) => a.priority - b.priority);
  return (node: ListLayoutNode, prop: 'display' | 'overflowY') => {
    const inline = node.styles.get(STYLE_KEY[prop]) ?? (prop === 'overflowY' && node.styles.get(STYLE_KEY.overflow));
    const names = new Set(node.className.split(/\s+/));
    let value = '';
    for (const rule of rules) {
      if (rule.prop !== prop || (inline && rule.priority < 10000)) continue;
      if (rule.classes.every((name) => names.has(name))) value = rule.value;
    }
    if (value) return prop === 'display' ? value === 'grid' : value === 'auto' || value === 'scroll';
    return !!inline && inline.value === (prop === 'display' ? gridValue() : scrollValue());
  };
}

// A bounded native recycler has no data-bake-virtual marker. Its own viewport is allowed.
export function pageListIssues(preview: PageListPreview, postcss: PostcssLoader): ListLayoutFinding[] {
  const errors: ListLayoutFinding[] = [];
  const pending: ListLayoutNode[] = [preview.mockBn._root];
  let matches: ReturnType<typeof classStyles> | undefined;
  while (pending.length) {
    const node = pending.pop()!;
    for (const child of node.children) pending.push(child);
    if (!node.attrs.has('data-bake-virtual')) continue;
    matches ??= classStyles(preview.mockBn._stats.stylesheets, postcss);
    const where = { file: preview.file, line: 1, column: 1, firstCommit: true };
    if (matches(node, 'display')) {
      errors.push({
        ...where,
        id: 'list-grid',
        subject: 'display',
        message: 'List requires a single column. Remove display: grid from the list container (list-grid).',
      });
    }
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (!matches(parent, 'overflowY')) continue;
      errors.push({
        ...where,
        id: 'list-nested-scroll',
        subject: 'overflow',
        message:
          'List follows the page scroll. Give List its own height or remove the scrolling parent (list-nested-scroll).',
      });
      break;
    }
  }
  return errors;
}
