// Build-time static inline style checker backed by the exact same single-source-of-truth contract
// (`validateInlineStyleEntry`, `validateInlineStyleKey`, `parseCssInlineString`, `BAKE_CSS_SUPPORTED_PROPS`)
// used by `@bake-native/core`'s native Signal style encoder (`style-keys.js` + `extra-css.js`).

import {
  BAKE_CSS_SUPPORTED_PROPS,
  parseCssInlineString,
  validateInlineStyleEntry,
  validateInlineStyleKey,
} from '@bake-native/core/host';
import {
  bothSides,
  isChoice,
  isUndefined,
  lit,
  literalPrefix,
  type StyleReading,
  styleCss,
  styleKeyOf,
} from './ast-utils.ts';
import { svgCssIssues } from './support.ts';

export interface InlineStyleFinding {
  id: 'inline-style-property' | 'inline-style-unencodable' | 'inline-style-value';
  subject: string;
  message: string;
  start: number;
}

/** A finding in the `style` of a component: its author may not expect that prop to be read as CSS. The rule stays last. */
export const componentStyleMessage = (message: string): string =>
  message.replace(
    / (\([\w-]+\)\.)$/,
    '. An object in the `style` of a component is checked as CSS, like the style of an element. If this one is not CSS, give the prop of your component another name. For a component of a package, write a wrapper that passes it on as `style={props.look}` $1',
  );

const CSS_FN_PREFIX_RE =
  /(?:^|[\s,/(+\-*])(?:env|var|calc|max|min|clamp|anchor|anchor-size|color-mix|light-dark|fit-content|minmax|repeat|linear-gradient|radial-gradient|conic-gradient|repeating-linear-gradient|repeating-radial-gradient|url)\s*\(/i;

function unwrapExpr(n: any): any {
  while (
    n &&
    (n.type === 'TSAsExpression' ||
      n.type === 'TSSatisfiesExpression' ||
      n.type === 'TSNonNullExpression' ||
      n.type === 'ParenthesizedExpression' ||
      n.type === 'TypeCastExpression')
  ) {
    n = n.expression;
  }
  return n;
}

function toCssPropName(key: string): string {
  if (key.startsWith('--')) return key;
  const camel = key.includes('-') ? key.replace(/-([a-z])/g, (_, c) => c.toUpperCase()) : key;
  const hyphenated = camel.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
  return hyphenated.startsWith('webkit-') ? '-' + hyphenated : hyphenated;
}

function extractStaticValue(node: any): { known: true; value: unknown } | { known: false } {
  const n = unwrapExpr(node);
  if (!n) return { known: false };
  if (n.type === 'Literal' || (n.type === 'TemplateLiteral' && !n.expressions.length)) {
    return { known: true, value: lit(n) };
  }
  if (isUndefined(n)) return { known: true, value: undefined };
  if (n.type === 'Identifier') {
    if (n.name === 'NaN') return { known: true, value: Number.NaN };
    if (n.name === 'Infinity') return { known: true, value: Number.POSITIVE_INFINITY };
    return { known: false };
  }
  if (n.type === 'UnaryExpression' && (n.operator === '-' || n.operator === '+')) {
    const arg = unwrapExpr(n.argument);
    if (arg?.type === 'Identifier' && arg.name === 'Infinity') {
      return { known: true, value: n.operator === '-' ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY };
    }
    const inner = extractStaticValue(arg);
    if (inner.known && typeof inner.value === 'number') {
      return { known: true, value: n.operator === '-' ? -inner.value : +inner.value };
    }
    return { known: false };
  }
  if (n.type === 'ArrayExpression') {
    const out: unknown[] = [];
    for (const el of n.elements) {
      if (!el || el.type === 'SpreadElement') return { known: false };
      const item = extractStaticValue(el);
      if (!item.known) return { known: false };
      out.push(item.value);
    }
    return { known: true, value: out };
  }
  if (n.type === 'ObjectExpression') {
    const out: Record<string, unknown> = {};
    for (const p of n.properties) {
      if (p.type !== 'Property' || p.computed) return { known: false };
      const k = p.key.type === 'Identifier' ? p.key.name : lit(p.key);
      if (typeof k !== 'string') return { known: false };
      const v = extractStaticValue(p.value);
      if (!v.known) return { known: false };
      out[k] = v.value;
    }
    return { known: true, value: out };
  }
  return { known: false };
}

function collectBranches(node: any, reading: StyleReading, seen = new Set<any>()): any[] {
  const { resolve, sides = bothSides } = reading;
  const n = unwrapExpr(node);
  if (!n || seen.has(n)) return [];
  seen.add(n);
  if (isChoice(n)) return sides(n).flatMap((side) => collectBranches(side, reading, seen));
  if (resolve) {
    const resolved = resolve(n);
    if (resolved && resolved.length) {
      const out: any[] = [];
      for (const item of resolved) {
        const u = unwrapExpr(item);
        if (!u) continue;
        if (u !== n && !seen.has(u) && isChoice(u)) {
          out.push(...collectBranches(u, reading, seen));
        } else {
          out.push(u);
        }
      }
      return out;
    }
  }
  return [n];
}

function collectReturnExpressions(block: any, out: any[]): void {
  if (!block || !Array.isArray(block.body)) return;
  for (const stmt of block.body) {
    if (!stmt) continue;
    if (stmt.type === 'ReturnStatement' && stmt.argument) out.push(stmt.argument);
    else if (stmt.type === 'IfStatement') {
      if (stmt.consequent?.type === 'ReturnStatement' && stmt.consequent.argument) out.push(stmt.consequent.argument);
      else if (stmt.consequent?.type === 'BlockStatement') collectReturnExpressions(stmt.consequent, out);
      if (stmt.alternate?.type === 'ReturnStatement' && stmt.alternate.argument) out.push(stmt.alternate.argument);
      else if (stmt.alternate?.type === 'BlockStatement') collectReturnExpressions(stmt.alternate, out);
    }
  }
}

type SvgStyleFinding = Omit<InlineStyleFinding, 'id'> & { id: 'svg-css' };

/** Check what the SVG renderer draws instead of applying HTML box style rules. */
export function inlineStyleIssues(
  node: any,
  opts: StyleReading | undefined,
  context: { svgTag: string },
): SvgStyleFinding[];
/**
 * Inspect an inline `style` AST node (object literal, style array, CSS string literal,
 * conditional/logical expression, or Pressable/Octane getter function) and return every
 * unsupported or unencodable inline declaration according to `@bake-native/core`'s single
 * source of truth.
 */
export function inlineStyleIssues(node: any, opts?: StyleReading): InlineStyleFinding[];
export function inlineStyleIssues(node: any, opts: StyleReading = {}, context?: { svgTag: string }) {
  const out: (InlineStyleFinding | SvgStyleFinding)[] = [];
  const seenNodes = new Set<any>();
  const seenFindings = new Set<string>();

  const pushFinding = (diag: { id: InlineStyleFinding['id']; key: string; message: string }, start: number) => {
    const dedup = `${start}:${diag.id}:${diag.key}:${diag.message}`;
    if (seenFindings.has(dedup)) return;
    seenFindings.add(dedup);
    out.push({ id: diag.id, subject: diag.key, message: diag.message, start });
  };

  const checkProp = (rawKey: string, valNode: any, start: number) => {
    const branches = collectBranches(valNode, opts);
    if (!branches.length) {
      const keyErr = validateInlineStyleKey(rawKey);
      if (keyErr) pushFinding(keyErr, start);
      return;
    }
    for (const branch of branches) {
      const extracted = extractStaticValue(branch);
      if (extracted.known) {
        const err = validateInlineStyleEntry(rawKey, extracted.value);
        if (err) pushFinding(err, start);
      } else {
        const prefix = literalPrefix(branch);
        if (prefix && CSS_FN_PREFIX_RE.test(prefix) && BAKE_CSS_SUPPORTED_PROPS.has(toCssPropName(rawKey))) {
          continue;
        }
        const keyErr = validateInlineStyleKey(rawKey);
        if (keyErr) pushFinding(keyErr, start);
      }
    }
  };

  const checkSvg = (expr: any, start: number) => {
    const css = styleCss(expr, opts);
    if (!css || !context) return;
    for (const { subject, message } of svgCssIssues(css, context.svgTag)) {
      out.push({ id: 'svg-css', subject, message, start });
    }
  };

  const visitStyleExpr = (expr: any) => {
    const n = unwrapExpr(expr);
    if (!n || seenNodes.has(n)) return;
    seenNodes.add(n);

    if (n.type === 'Literal' || (n.type === 'TemplateLiteral' && !n.expressions.length)) {
      if (context) return checkSvg(n, n.start ?? 0);
      const raw = lit(n);
      if (typeof raw === 'string' && raw.trim()) {
        const parsed = parseCssInlineString(raw);
        for (const [k, v] of Object.entries(parsed)) {
          const err = validateInlineStyleEntry(k, v);
          if (err) pushFinding(err, n.start ?? 0);
        }
      }
      return;
    }

    if (n.type === 'ObjectExpression') {
      for (const p of n.properties) {
        if (!p) continue;
        if (p.type === 'SpreadElement') {
          visitStyleExpr(p.argument);
          continue;
        }
        if (p.type !== 'Property') continue;
        if (context) {
          checkSvg({ type: 'ObjectExpression', properties: [p] }, p.start ?? n.start ?? 0);
          continue;
        }
        const rawKey = styleKeyOf(p, opts.resolve);
        if (typeof rawKey !== 'string') continue;
        checkProp(rawKey, p.value, p.start ?? n.start ?? 0);
      }
      return;
    }

    if (n.type === 'ArrayExpression') {
      for (const el of n.elements) {
        if (!el) continue;
        if (el.type === 'SpreadElement') visitStyleExpr(el.argument);
        else visitStyleExpr(el);
      }
      return;
    }

    if (isChoice(n)) {
      for (const side of (opts.sides ?? bothSides)(n)) visitStyleExpr(side);
      return;
    }

    if (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression') {
      if (n.body?.type === 'BlockStatement') {
        const returns: any[] = [];
        collectReturnExpressions(n.body, returns);
        for (const r of returns) visitStyleExpr(r);
      } else if (n.body) {
        visitStyleExpr(n.body);
      }
      return;
    }

    if (opts.resolve) {
      for (const resolved of opts.resolve(n)) {
        if (resolved && resolved !== n) visitStyleExpr(resolved);
      }
    }
  };

  visitStyleExpr(node);
  return out;
}
