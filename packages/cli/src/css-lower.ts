// `bake build` for a native target: lowers the bundled stylesheet to what the native CSS engine
// reads. The engine has no cascade layers, registered properties, feature queries or CSS Color 4
// functions, which is what Tailwind v4 and other current CSS tooling write. Every step keeps the
// computed values Chromium gets. What cannot be lowered is left as written for the CSS checks,
// which reject it unless the app lists it as web-only (docs/design/react-shadcn-native.md).
//
// The bundle is the app's stylesheets in import order, each after a `/*! bake-css-source: <file> */`
// comment (build.ts). A stylesheet with nothing to lower comes back unchanged, byte for byte.
import { mixColors, parseColor, serializeColor, type Color } from './css-color.ts';

export const SOURCE_MARK = 'bake-css-source:';
/** `css` after the comment that names its source file. */
export const markSource = (file: string, css: string): string => `/*! ${SOURCE_MARK} ${file} */\n${css}`;
/** `css` without the source comments. */
export const withoutSourceMarks = (css: string): string => css.replace(/\/\*! bake-css-source: [^*]*\*\/\n?/g, '');
const markedSource = (text: string): string | null =>
  text.startsWith(`! ${SOURCE_MARK}`) ? text.slice(SOURCE_MARK.length + 2).trim() : null;

/** The cascade layer the control baseline is in on the web when the app's stylesheet has layers. */
export const BASELINE_LAYER = 'bake-controls';

// One id selector per layer rank: `:not(#_#_)` always matches (no element has the id) and adds
// two ids to the specificity, so a later layer wins over an earlier one whatever its selectors.
const BOOST_ID = '#_';
const COLOR_FUNCTION = /\b(oklch|oklab|lab|lch)\(/i;
const MAY_NEED_LOWERING = /@layer\b|@property\b|@supports\b|\b(?:oklch|oklab|lab|lch|color-mix)\(|\\['"]/i;
/** A cheap first answer: false means `lowerCss` returns the stylesheet as it is. */
export const mayNeedLowering = (css: string): boolean => MAY_NEED_LOWERING.test(css);
/** `@supports` params as the engine compares them (lint.rs `native_gate`). */
const gate = (params: string): string => params.toLowerCase().replace(/\s+/g, '');
const NATIVE_ONLY = '(-bake-native:true)',
  WEB_ONLY = 'not(-bake-native:true)';

/** The index after the `)` that closes the `(` at `open`, or -1. Skips strings. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === '"' || c === "'") {
      i = text.indexOf(c, i + 1);
      if (i < 0) return -1;
    } else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i + 1;
  }
  return -1;
}

/** Splits at top-level `separator` characters (outside parentheses, brackets and strings). */
function splitTop(text: string, separator: string): string[] {
  const out: string[] = [];
  let depth = 0,
    start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') i++;
    else if (c === '"' || c === "'") {
      const end = text.indexOf(c, i + 1);
      if (end < 0) break;
      i = end;
    } else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (depth === 0 && c === separator) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

/** Replaces each call of a function `names` matches, innermost first; `replace(name, args)`
 *  returns the new text or null to keep the call. */
function replaceCalls(
  text: string,
  names: RegExp,
  replace: (name: string, args: string) => string | null | undefined,
): string {
  let from = 0;
  for (;;) {
    names.lastIndex = from;
    const m = names.exec(text);
    if (!m) return text;
    const open = m.index + m[0].length - 1,
      end = closing(text, open);
    if (end < 0) return text;
    const args = replaceCalls(text.slice(open + 1, end - 1), new RegExp(names.source, names.flags), replace);
    const next = replace(m[1].toLowerCase(), args);
    const call = next ?? `${m[1]}(${args})`;
    text = text.slice(0, m.index) + call + text.slice(end);
    from = m.index + call.length;
  }
}

const VAR = /var\(\s*(--[\w-]+)\s*\)/g;

/** `color-mix()` arguments -> { space, colors: [text, text], weights: [percent | null, ...] }, or null. */
function mixArguments(args: string): { space: string; colors: string[]; weights: (number | null)[] } | null {
  const parts = splitTop(args, ',').map((p) => p.trim());
  const method = /^in\s+([a-z-]+)(?:\s+(shorter)\s+hue)?$/i.exec(parts[0] ?? '');
  if (parts.length !== 3 || !method) return null;
  const colors: string[] = [],
    weights: (number | null)[] = [];
  for (const operand of parts.slice(1)) {
    const tokens = splitTop(operand, ' ').filter(Boolean);
    const at = tokens.findIndex((t) => /^[\d.]+%$/.test(t));
    weights.push(at < 0 ? null : Number(tokens[at].slice(0, -1)));
    colors.push(tokens.filter((_, i) => i !== at).join(' '));
  }
  return { space: method[1].toLowerCase(), colors, weights };
}

// --- @supports

interface SupportsCondition {
  unknown?: boolean;
  test?: string;
  not?: SupportsCondition;
  and?: SupportsCondition[];
  or?: SupportsCondition[];
}

/** The condition as a tree: { not }, { and: [] }, { or: [] }, { test: 'prop: value' } or { unknown }. */
function parseCondition(text: string): SupportsCondition {
  let i = 0;
  const space = () => {
    while (/\s/.test(text[i] ?? '')) i++;
  };
  const word = (w: string): boolean => {
    space();
    if (text.slice(i, i + w.length).toLowerCase() !== w || !/[\s(]/.test(text[i + w.length] ?? '')) return false;
    i += w.length;
    return true;
  };
  function inner(): SupportsCondition {
    space();
    if (text[i] !== '(') {
      // selector(), font-tech(), ...: a function test this build cannot answer.
      const open = text.indexOf('(', i),
        end = open < 0 ? -1 : closing(text, open);
      if (end < 0) throw new Error('unreadable');
      i = end;
      return { unknown: true };
    }
    const end = closing(text, i);
    if (end < 0) throw new Error('unreadable');
    const body = text.slice(i + 1, end - 1).trim();
    i = end;
    if (/^(?:\(|not[\s(])/i.test(body) || !/^-{0,2}[a-z][\w-]*\s*:/i.test(body)) return parseCondition(body);
    return { test: body };
  }
  if (word('not')) return { not: inner() };
  const first = inner(),
    rest: SupportsCondition[] = [];
  let op: 'and' | 'or' | null = null;
  for (;;) {
    const next = word('and') ? 'and' : word('or') ? 'or' : null;
    if (!next) break;
    if (op && op !== next) throw new Error('unreadable');
    op = next;
    rest.push(inner());
  }
  space();
  if (i < text.length) throw new Error('unreadable');
  return op ? ({ [op]: [first, ...rest] } as SupportsCondition) : first;
}

function evaluate(node: SupportsCondition, answers: Map<string, boolean>): boolean {
  if (node.unknown) return false;
  if (node.test !== undefined) return answers.get(node.test) === true;
  if (node.not) return !evaluate(node.not, answers);
  return node.and ? node.and.every((n) => evaluate(n, answers)) : node.or!.some((n) => evaluate(n, answers));
}

function tests(node: SupportsCondition, out: Set<string>): void {
  if (node.test !== undefined) out.add(node.test);
  else for (const child of node.not ? [node.not] : (node.and ?? node.or ?? [])) tests(child, out);
}

// --- selectors

/** `selector` with `boost` inserted after its last compound, before a pseudo-element. */
function boosted(selector: string, boost: string): string {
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
  return s.slice(0, at) + boost + s.slice(at) + selector.slice(s.length);
}

const boost = (rank: number): string => (rank > 0 ? `:not(${BOOST_ID.repeat(rank)})` : '');

/** Whether the stylesheet has anything this module rewrites. */
function needsLowering(root: any): boolean {
  let needs = false;
  root.walk((node: any) => {
    if (node.type === 'atrule')
      needs ||=
        node.name === 'layer' ||
        node.name === 'property' ||
        (node.name === 'supports' && gate(node.params) !== NATIVE_ONLY);
    else if (node.type === 'decl') needs ||= COLOR_FUNCTION.test(node.value) || /\bcolor-mix\(/i.test(node.value);
    else if (node.type === 'rule') needs ||= /\\['"]/.test(node.selector);
    if (needs) return false;
  });
  return needs;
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

  const file = new Map<any, { name: string; line: number } | null>(); // top-level node -> { name, line: the line its source starts after }
  let current: { name: string; line: number } | null = null;
  for (const node of [...root.nodes]) {
    const name = node.type === 'comment' ? markedSource(node.text) : null;
    if (name === null) {
      file.set(node, current);
      continue;
    }
    current = { name, line: node.source.end.line };
    // The comment goes; what follows keeps its place in the text.
    if (node.next())
      node.next().raws.before = (node.raws.before ?? '') + (node.next().raws.before ?? '').replace(/^\n/, '');
    node.remove();
  }
  const top = (node: any): any => {
    while (node.parent && node.parent.type !== 'root') node = node.parent;
    return node;
  };
  // Where each node was written, by its `source`: lowering moves rules out of their layers and
  // clones some, and both keep the source object.
  const origin = new Map<any, { name: string; line: number } | null | undefined>();
  root.walk((node: any) => {
    if (node.source) origin.set(node.source, file.get(top(node)));
  });
  const written = new Map<any, string>(); // rule -> its selector as the source wrote it
  root.walkRules((rule: any) => {
    written.set(rule, rule.selector);
  });

  const probe = (lines: string[]): boolean[] => {
    if (!lines.length) return [];
    if (customProbe) return customProbe(lines);
    const bad = new Set(lint!(lines.join('\n')).map((f) => f.line));
    return lines.map((_, i) => !bad.has(i + 1));
  };
  lowerColors(root);
  lowerSupports(root, supports ?? ((list) => probe(list.map((d) => `.s{${d}}`))));
  const initial = lowerProperties(postcss, root);
  lowerMixes(postcss, root);
  const layers = lowerLayers(root, (rule) => file.get(top(rule))?.name === baseline, initial);
  root.walkRules((rule: any) => {
    if (/\\['"]/.test(rule.selector)) rule.selector = rule.selector.replace(/\\'/g, '\\27 ').replace(/\\"/g, '\\22 ');
  });
  for (const [hole, rule] of aside) hole.replaceWith(rule);

  // The engine's own check on the result. What it rejects and the app lists as web-only is left
  // out for this target: first whole selectors, then declarations and at-rules.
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

// --- web-only

const same = (a: string, b: string): boolean =>
  a.replace(/\(\)$/, '').toLowerCase() === b.replace(/\(\)$/, '').toLowerCase();
const matchesEntry = (entry: string, key: string): boolean =>
  entry.endsWith('*') ? key.toLowerCase().startsWith(entry.slice(0, -1).toLowerCase()) : same(entry, key);

/** The web-only entry that names this declaration: its property, or `property: value`. */
function declarationEntry(decl: any, allow: string[]): string | undefined {
  const compact = (text: string): string => text.replace(/\s+/g, '').toLowerCase();
  return allow.find((entry) => {
    if (/^[:@]/.test(entry)) return false;
    const colon = entry.indexOf(':');
    if (colon < 0) return entry.toLowerCase() === decl.prop.toLowerCase();
    return (
      entry.slice(0, colon).trim().toLowerCase() === decl.prop.toLowerCase() &&
      compact(entry.slice(colon + 1)) === compact(decl.value)
    );
  });
}

// Pseudo-classes whose argument is a selector list: an entry may sit inside one, as Tailwind's
// `group-has-*` and `has-*` variants write it (`:is(:where(.group):has(> svg) *)`,
// `:not(:has(~ x))`). One left with an empty argument goes too.
const SELECTOR_ARGUMENT = /^:(?:is|where|not|matches|-webkit-any)$/i;

/** `selector` without the pseudo-classes and pseudo-elements `allow` names, and the entries used. */
function withoutPseudos(selector: string, allow: string[]): { text: string; used: string[] } {
  const { text, used } = strip(selector, allow);
  return { text: !text || /^[>+~]/.test(text) ? `*${text}` : text, used };
}

function strip(selector: string, allow: string[]): { text: string; used: string[] } {
  let text = '',
    brackets = 0;
  const used: string[] = [];
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (c === '\\') {
      text += selector.slice(i, i + 2);
      i++;
      continue;
    }
    if (c === '[') brackets++;
    else if (c === ']') brackets--;
    const name = brackets === 0 && c === ':' ? /^::?[\w-]+/.exec(selector.slice(i))?.[0] : null;
    if (!name) {
      text += c;
      continue;
    }
    const end = selector[i + name.length] === '(' ? closing(selector, i + name.length) : i + name.length;
    const entry = end > 0 ? allow.find((e) => e.startsWith(':') && matchesEntry(e, name)) : null;
    if (entry) used.push(entry);
    else if (end > i + name.length && SELECTOR_ARGUMENT.test(name)) {
      const inner = strip(selector.slice(i + name.length + 1, end - 1), allow);
      used.push(...inner.used);
      if (inner.text) text += `${name}(${inner.text})`;
    } else text += selector.slice(i, end > 0 ? end : i + name.length);
    i = (end > 0 ? end : i + name.length) - 1;
  }
  return { text: text.trim(), used };
}

/** Leaves out the selectors the check rejects only for what `allow` names. A rule with no
 *  selector left goes. Returns whether anything changed. */
function dropSelectors(
  rules: any[],
  allow: string[],
  probe: (lines: string[]) => boolean[],
  dropped: { entry: string; text: string }[],
): boolean {
  const lists = rules.map((rule) => splitTop(rule.selector, ','));
  const all = lists.flat();
  const accepted = probe(all.map((s) => `${s.trim()}{}`));
  const stripped = all.map((s, i) => (accepted[i] ? null : withoutPseudos(s, allow)));
  const candidates = stripped.flatMap((x, i) => (x?.used.length ? [i] : []));
  const clean = probe(candidates.map((i) => `${stripped[i]!.text}{}`));
  const drop = new Set(candidates.filter((_, k) => clean[k]));
  let at = 0,
    changed = false;
  rules.forEach((rule, r) => {
    const keep: string[] = [];
    for (const selector of lists[r]) {
      if (drop.has(at)) for (const entry of new Set(stripped[at]!.used)) dropped.push({ entry, text: selector.trim() });
      else keep.push(selector);
      at++;
    }
    if (keep.length === lists[r].length) return;
    changed = true;
    if (keep.length) rule.selector = keep.join(',');
    else rule.remove();
  });
  return changed;
}

/** oklch(), oklab(), lab() and lch() with literal arguments -> rgb(). */
function lowerColors(root: any): void {
  root.walkDecls((decl: any) => {
    if (COLOR_FUNCTION.test(decl.value)) decl.value = literalColors(decl.value);
  });
  root.walkAtRules('property', (rule: any) =>
    rule.walkDecls('initial-value', (decl: any) => {
      decl.value = literalColors(decl.value);
    }),
  );
}

function literalColors(text: string): string {
  return replaceCalls(text, /\b(oklch|oklab|lab|lch)\(/gi, (name, args) => {
    const color = /\b(?:var|calc|env)\(/i.test(args) ? null : parseColor(`${name}(${args})`);
    return color && serializeColor(color);
  });
}

/** color-mix() of two literal colors -> the mixed color. */
function literalMixes(text: string): string {
  return replaceCalls(text, /\b(color-mix)\(/gi, (_, args) => {
    const mix = mixArguments(args);
    const colors = mix?.colors.map(parseColor);
    const mixed = colors?.every(Boolean)
      ? mixColors(mix!.space, colors[0]!, mix!.weights[0], colors[1]!, mix!.weights[1])
      : null;
    return mixed && serializeColor(mixed);
  });
}

/** Answers each `@supports` with the engine's own checks: the block's rules stay or go. A query
 *  that names `-bake-native` is the engine's and stays as written. */
function lowerSupports(root: any, supports: (declarations: string[]) => boolean[]): void {
  const rules: { rule: any; condition: SupportsCondition }[] = [];
  const asked = new Set<string>();
  root.walkAtRules('supports', (rule: any) => {
    if (gate(rule.params) === NATIVE_ONLY || gate(rule.params) === WEB_ONLY) return;
    let condition: SupportsCondition;
    try {
      condition = parseCondition(rule.params);
    } catch {
      return;
    }
    tests(condition, asked);
    rules.push({ rule, condition });
  });
  if (!rules.length) return;
  const list = [...asked];
  // A test is asked as the lowered stylesheet would write it.
  const lowered = list.map((t) => literalMixes(literalColors(t)));
  const answers = new Map(supports(lowered).map((ok, i) => [list[i], ok]));
  // Inner queries first: an outer block that goes takes them along.
  for (const { rule, condition } of rules.reverse()) {
    if (!rule.parent) continue;
    if (evaluate(condition, answers)) rule.replaceWith(rule.nodes ?? []);
    else rule.remove();
  }
}

/** `@property` -> its initial value on every element (`inherits: false`) or on the root. Returns
 *  the rules it wrote: they are the lowest in the cascade, below every layer. */
function lowerProperties(postcss: any, root: any): Set<any> {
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
  add('*, ::before, ::after, ::backdrop', every);
  return written;
}

/** color-mix() -> the mixed color. An operand that is a custom property (a theme token) becomes a
 *  derived property declared wherever that token is: its value is the mix for that declaration. */
function lowerMixes(postcss: any, root: any): void {
  const tokens = new Map<string, { decl: any; rule: any }[]>(); // --name -> [{ decl, rule }]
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
  /** Whether `rule` applies whatever the media, container or feature queries say. */
  const unconditional = (rule: any): boolean => {
    for (let node = rule.parent; node.type !== 'root'; node = node.parent) if (node.name !== 'layer') return false;
    return true;
  };
  /** The declaration that gives `name` its value on the elements `rule` matches: the one in
   *  `rule`, or the only one there is when that is on the root. Anything else depends on the
   *  element, which the build does not know. */
  function declarationFor(name: string, rule: any): any {
    const own = inRule(name, rule);
    if (own) return own;
    const all = tokens.get(name) ?? [];
    return all.length === 1 && rootRules.has(all[0].rule) && unconditional(all[0].rule) ? all[0].decl : null;
  }
  /** The literal color `name` has in `rule`. */
  function tokenColor(name: string, rule: any, seen = new Set<string>()): Color | null {
    if (seen.has(name)) return null;
    seen.add(name);
    const decl = declarationFor(name, rule);
    if (!decl) return null;
    const value = literalMixes(decl.value.trim());
    const alias = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value);
    return alias ? tokenColor(alias[1], rule, seen) : parseColor(value);
  }
  const derived = new Map<string, string | null>(); // color-mix text -> property name, or null when it cannot be derived
  let mixes = 0;
  function derive(args: string): string | null {
    const mix = mixArguments(args);
    const names = [...new Set([...args.matchAll(VAR)].map((m) => m[1]))];
    if (!mix || !names.length || mix.colors.some((c) => /\b(?:var|calc|env)\(/i.test(c.replace(VAR, '')))) return null;
    const rules = new Set(names.flatMap((n) => (tokens.get(n) ?? []).map((t) => t.rule)));
    if (!rules.size) return null;
    // Every declaration of an operand gets the mix for its value. One that cannot be computed
    // there would leave the elements it matches with another declaration's mix.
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

interface LayerNode {
  children: Map<string, LayerNode>;
  rank?: number;
}

/** Unwraps `@layer` in place. The cascade order between layers becomes specificity: a rule of the
 *  n-th layer gets n more id selectors, unlayered rules one more than the last layer, and the
 *  control baseline none. `!important` declarations are ranked the other way round, as in the cascade. */
function lowerLayers(root: any, isBaseline: (rule: any) => boolean, initial: Set<any>): boolean {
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

/** Whether `css` has a cascade layer besides the baseline's: what keeps the baseline in its layer
 *  (settleBaselineLayer). `bake dev` asks it of each stylesheet the page loads. */
export function usesCascadeLayers(postcss: any, css: string): boolean {
  return /@layer\b|@import\b/i.test(css) && layersIn(postcss.parse(css));
}
