// `bake build` for a native target: prepares the bundled stylesheet for `bake-css`.
//
// `bake-css` natively implements CSS Cascade Level 5 (`@layer`, `revert`, `revert-layer`),
// CSS Properties and Values Level 1 (`@property`), and CSS Color 4/5 (`oklch`, `oklab`, `lab`,
// `lch`, `color(srgb|srgb-linear)`, `color-mix()`, relative colors). This pass only handles
// build-time concerns that belong in the compiler:
// - Folding `@supports` queries against the target engine's capability checks
// - Folding Tailwind dev `calc(infinity * 1px)` lengths to 32-bit px limits
// - Wrapping the default stylesheets in `@layer bake-controls` and the ready-made parts in
//   `@layer bake-ui` when author `@layer` rules exist
// - Normalizing escaped quote sequences (`\'`, `\"`) in selectors
// - Pruning app-declared `webOnly` selectors, declarations, and at-rules
import { INFINITY, lowerInfinity } from './infinity.ts';
import { wrapBaselineLayer } from './layers.ts';
import { lowerSupports } from './supports.ts';
import { gate, markedSource, mayNeedLowering, NATIVE_ONLY, WEB_ONLY, withoutSourceMarks } from './utils.ts';
import { declarationEntry, dropSelectors } from './web-only.ts';

/** Whether the stylesheet has anything this module rewrites. */
function needsLowering(root: any): boolean {
  let needs = false;
  root.walk((node: any) => {
    if (node.type === 'atrule')
      needs ||= node.name === 'layer' || (node.name === 'supports' && gate(node.params) !== NATIVE_ONLY);
    else if (node.type === 'decl') needs ||= INFINITY.test(node.value);
    else if (node.type === 'rule') needs ||= /\\['"]/.test(node.selector);
    if (needs) return false;
  });
  return needs;
}

/** `calc(infinity * 1px)` -> `2147483647px` (Tailwind dev `rounded-full`). */
function lowerValues(root: any): void {
  root.walkDecls((decl: any) => {
    decl.value = lowerInfinity(decl.value);
  });
}

/** The stylesheet as text, and the node a line and column of that text is in. */
function write(postcss: any, root: any) {
  let css = '';
  const starts: number[] = [],
    nodes: any[] = [];
  postcss.stringify(root, (text: string, node: any, type?: string) => {
    if (node && type !== 'end') {
      starts.push(css.length);
      nodes.push(node);
    }
    css += text;
  });
  const lines = [0];
  for (let i = css.indexOf('\n'); i >= 0; i = css.indexOf('\n', i + 1)) lines.push(i + 1);
  return {
    css,
    node({ line, column }: { line: number; column: number }): any {
      const offset = (lines[line - 1] ?? 0) + Math.max(0, column - 1);
      let lo = 0,
        hi = starts.length - 1,
        found = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (starts[mid] <= offset) {
          found = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      return found < 0 ? null : nodes[found];
    },
  };
}

export interface CssLintFinding {
  line: number;
  column: number;
  id: string;
  kind: string;
  message: string;
  [key: string]: any;
}

export interface LowerCssOptions {
  /** The names of the default stylesheets (`markSource`). */
  baseline?: string[];
  /** The names of the stylesheets of the ready-made parts. */
  parts?: string[];
  lint?: (css: string) => CssLintFinding[];
  probe?: (lines: string[]) => boolean[];
  webOnly?: string[];
  supports?: (declarations: string[]) => boolean[];
}

export function lowerCss(
  postcss: any,
  css: string,
  { baseline = [], parts = [], lint, probe: customProbe, webOnly = [], supports }: LowerCssOptions = {},
) {
  const allow = webOnly.map((entry) => entry.trim()).filter(Boolean);
  if (!allow.length && !mayNeedLowering(css)) return { css: withoutSourceMarks(css), lowered: false as const };
  const root = (typeof postcss === 'function' && !postcss.parse ? (postcss = postcss()) : postcss).parse(css);
  // `@supports not (-bake-native: true)` holds web-only rules the engine skips: left as written.
  const aside: [any, any][] = [];
  root.walkAtRules('supports', (rule: any) => {
    if (gate(rule.params) !== WEB_ONLY) return;
    const hole = postcss.comment({ text: 'bake-web-only', raws: rule.raws });
    rule.replaceWith(hole);
    aside.push([hole, rule]);
  });
  if (!allow.length && !needsLowering(root)) return { css: withoutSourceMarks(css), lowered: false as const };

  const file = new Map<any, { name: string; line: number } | null>();
  let current: { name: string; line: number } | null = null;
  for (const node of [...root.nodes]) {
    const name = node.type === 'comment' ? markedSource(node.text) : null;
    if (name === null) {
      file.set(node, current);
      continue;
    }
    current = { name, line: node.source.end.line };
    if (node.next())
      node.next().raws.before = (node.raws.before ?? '') + (node.next().raws.before ?? '').replace(/^\n/, '');
    node.remove();
  }
  const top = (node: any): any => {
    while (node.parent && node.parent.type !== 'root') node = node.parent;
    return node;
  };
  const origin = new Map<any, { name: string; line: number } | null | undefined>();
  root.walk((node: any) => {
    if (node.source) origin.set(node.source, file.get(top(node)));
  });
  const written = new Map<any, string>();
  root.walkRules((rule: any) => {
    written.set(rule, rule.selector);
  });

  const probe = (lines: string[]): boolean[] => {
    if (!lines.length) return [];
    if (customProbe) return customProbe(lines);
    const bad = new Set(lint!(lines.join('\n')).map((f) => f.line));
    return lines.map((_, i) => !bad.has(i + 1));
  };
  lowerValues(root);
  lowerSupports(root, supports ?? ((list) => probe(list.map((d) => `.s{${d}}`))));
  const from = (names: string[]) => (node: any) => names.includes(file.get(top(node))?.name ?? '');
  const layers = wrapBaselineLayer(postcss, root, from(baseline), from(parts));
  root.walkRules((rule: any) => {
    if (/\\['"]/.test(rule.selector)) rule.selector = rule.selector.replace(/\\'/g, '\\27 ').replace(/\\"/g, '\\22 ');
  });
  for (const [hole, rule] of aside) hole.replaceWith(rule);

  const dropped: { entry: string; text: string }[] = [];
  let out = write(postcss, root);
  let findings: CssLintFinding[] = lint ? lint(out.css) : [];
  if (findings.length && allow.length) {
    const rules = new Set(findings.map((f) => out.node(f)).filter((n) => n?.type === 'rule'));
    if (dropSelectors([...rules], allow, probe, dropped)) {
      out = write(postcss, root);
      findings = lint!(out.css);
    }
    let removed = false;
    for (const node of new Set(findings.map((f) => out.node(f)))) {
      const entry =
        node?.type === 'decl'
          ? declarationEntry(node, allow)
          : node?.type === 'atrule'
            ? allow.find((e) => e.toLowerCase() === `@${node.name}`)
            : null;
      if (!entry) continue;
      dropped.push({
        entry,
        text: node.type === 'decl' ? `${node.prop}: ${node.value}` : `@${node.name} ${node.params}`.trim(),
      });
      const parent = node.parent;
      node.remove();
      if (parent.type === 'rule' && !parent.nodes.length) parent.remove();
      removed = true;
    }
    if (removed) {
      out = write(postcss, root);
      findings = lint!(out.css);
    }
  }
  const located = findings.map((f) => {
    const node = out.node(f);
    let rule = node;
    while (rule && !written.has(rule)) rule = rule.parent;
    let from = node;
    while (from && !(from.source?.start && origin.get(from.source))) from = from.parent;
    const source = from ? origin.get(from.source) : null;
    return {
      ...f,
      file: source?.name ?? null,
      line: source ? from.source.start.line - source.line : 1,
      column: source ? from.source.start.column : 1,
      selector: rule ? written.get(rule) : null,
    };
  });
  return { css: out.css, lowered: true as const, layers, findings: located, dropped };
}
