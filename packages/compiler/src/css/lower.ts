// `bake build` for a native target: lowers the bundled stylesheet to what the native CSS engine
// reads. The engine has no cascade layers, registered properties, feature queries or CSS Color 4
// functions, which is what Tailwind v4 and other current CSS tooling write, and no infinite calc()
// lengths, which Tailwind writes when it runs for development (`bake dev`). Every step keeps the
// computed values Chromium gets. What cannot be lowered is left as written for the CSS checks,
// which reject it unless the app lists it as web-only (docs/design/react-shadcn-native.md).
import { mixColors, parseColor, serializeColor, type Color } from './color.ts';
import { INFINITY, lowerInfinity } from './infinity.ts';
import { lowerLayers, lowerProperties } from './layers.ts';
import { lowerSupports } from './supports.ts';
import {
  COLOR_FUNCTION,
  gate,
  literalColors,
  literalMixes,
  markedSource,
  mayNeedLowering,
  mixArguments,
  NATIVE_ONLY,
  replaceCalls,
  splitTop,
  WEB_ONLY,
  withoutSourceMarks,
} from './utils.ts';
import { declarationEntry, dropSelectors } from './web-only.ts';

const VAR = /var\(\s*(--[\w-]+)\s*\)/g;

/** Whether the stylesheet has anything this module rewrites. */
function needsLowering(root: any): boolean {
  let needs = false;
  root.walk((node: any) => {
    if (node.type === 'atrule')
      needs ||=
        node.name === 'layer' ||
        node.name === 'property' ||
        (node.name === 'supports' && gate(node.params) !== NATIVE_ONLY);
    else if (node.type === 'decl')
      needs ||= COLOR_FUNCTION.test(node.value) || /\bcolor-mix\(/i.test(node.value) || INFINITY.test(node.value);
    else if (node.type === 'rule') needs ||= /\\['"]/.test(node.selector);
    if (needs) return false;
  });
  return needs;
}

/** oklch(), oklab(), lab() and lch() with literal arguments -> rgb(); calc(infinity * 1px) -> 2147483647px. */
function lowerValues(root: any): void {
  root.walkDecls((decl: any) => {
    if (COLOR_FUNCTION.test(decl.value)) decl.value = literalColors(decl.value);
    decl.value = lowerInfinity(decl.value);
  });
  root.walkAtRules('property', (rule: any) =>
    rule.walkDecls('initial-value', (decl: any) => {
      decl.value = literalColors(decl.value);
    }),
  );
}

/** color-mix() -> the mixed color. An operand that is a custom property (a theme token) becomes a
 *  derived property declared wherever that token is: its value is the mix for that declaration. */
function lowerMixes(postcss: any, root: any): void {
  const tokens = new Map<string, { decl: any; rule: any }[]>();
  const rootRules = new Set<any>();
  root.walkDecls(/^--/, (decl: any) => {
    const rule = decl.parent;
    if (rule.type !== 'rule') return;
    if (!tokens.has(decl.prop)) tokens.set(decl.prop, []);
    tokens.get(decl.prop)!.push({ decl, rule });
    if (splitTop(rule.selector, ',').some((s) => /^(?::root|html)$/.test(s.trim()))) rootRules.add(rule);
  });
  const inRule = (name: string, rule: any): any =>
    (
      tokens.get(name) as
        | ({ decl: any; rule: any }[] & {
            findLast(p: (t: { decl: any; rule: any }) => boolean): { decl: any; rule: any } | undefined;
          })
        | undefined
    )?.findLast((t) => t.rule === rule)?.decl;
  const unconditional = (rule: any): boolean => {
    for (let node = rule.parent; node.type !== 'root'; node = node.parent) if (node.name !== 'layer') return false;
    return true;
  };
  function declarationFor(name: string, rule: any): any {
    const own = inRule(name, rule);
    if (own) return own;
    const all = tokens.get(name) ?? [];
    return all.length === 1 && rootRules.has(all[0].rule) && unconditional(all[0].rule) ? all[0].decl : null;
  }
  function tokenColor(name: string, rule: any, seen = new Set<string>()): Color | null {
    if (seen.has(name)) return null;
    seen.add(name);
    const decl = declarationFor(name, rule);
    if (!decl) return null;
    const value = literalMixes(decl.value.trim());
    const alias = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value);
    return alias ? tokenColor(alias[1], rule, seen) : parseColor(value);
  }
  const derived = new Map<string, string | null>();
  let mixes = 0;
  function derive(args: string): string | null {
    const mix = mixArguments(args);
    const names = [...new Set([...args.matchAll(VAR)].map((m) => m[1]))];
    if (!mix || !names.length || mix.colors.some((c) => /\b(?:var|calc|env)\(/i.test(c.replace(VAR, '')))) return null;
    const rules = new Set(names.flatMap((n) => (tokens.get(n) ?? []).map((t) => t.rule)));
    if (!rules.size) return null;
    const values = new Map<any, Color>();
    for (const rule of rules) {
      const colors = mix.colors.map((c) => {
        const token = /^var\(\s*(--[\w-]+)\s*\)$/.exec(c);
        return token ? tokenColor(token[1], rule) : parseColor(c);
      });
      const mixed = colors.every(Boolean)
        ? mixColors(mix.space, colors[0]!, mix.weights[0], colors[1]!, mix.weights[1])
        : null;
      if (!mixed) return null;
      values.set(rule, mixed);
    }
    let prop: string;
    do prop = `--bake-mix-${++mixes}`;
    while (tokens.has(prop));
    for (const [rule, mixed] of values) {
      const after = names
        .map((n) => inRule(n, rule))
        .filter(Boolean)
        .at(-1);
      after.after(postcss.decl({ prop, value: serializeColor(mixed) }));
    }
    return prop;
  }
  root.walkDecls((decl: any) => {
    if (!/\bcolor-mix\(/i.test(decl.value) || decl.prop.startsWith('--bake-mix-')) return;
    decl.value = replaceCalls(literalMixes(decl.value), /\b(color-mix)\(/gi, (_, args) => {
      const key = args.replace(/\s+/g, ' ').trim();
      if (!derived.has(key)) derived.set(key, derive(args));
      const prop = derived.get(key);
      return prop && `var(${prop})`;
    });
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
  baseline?: string;
  lint?: (css: string) => CssLintFinding[];
  probe?: (lines: string[]) => boolean[];
  webOnly?: string[];
  supports?: (declarations: string[]) => boolean[];
}

export function lowerCss(
  postcss: any,
  css: string,
  { baseline, lint, probe: customProbe, webOnly = [], supports }: LowerCssOptions = {},
) {
  if (!mayNeedLowering(css)) return { css: withoutSourceMarks(css), lowered: false as const };
  const root = (typeof postcss === 'function' && !postcss.parse ? (postcss = postcss()) : postcss).parse(css);
  // `@supports not (-bake-native: true)` holds web-only rules the engine skips: left as written.
  const aside: [any, any][] = [];
  root.walkAtRules('supports', (rule: any) => {
    if (gate(rule.params) !== WEB_ONLY) return;
    const hole = postcss.comment({ text: 'bake-web-only', raws: rule.raws });
    rule.replaceWith(hole);
    aside.push([hole, rule]);
  });
  if (!needsLowering(root)) return { css: withoutSourceMarks(css), lowered: false as const };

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
  const initial = lowerProperties(postcss, root);
  lowerMixes(postcss, root);
  const layers = lowerLayers(root, (rule) => file.get(top(rule))?.name === baseline, initial);
  root.walkRules((rule: any) => {
    if (/\\['"]/.test(rule.selector)) rule.selector = rule.selector.replace(/\\'/g, '\\27 ').replace(/\\"/g, '\\22 ');
  });
  for (const [hole, rule] of aside) hole.replaceWith(rule);

  const allow = webOnly.map((entry) => entry.trim()).filter(Boolean);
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
