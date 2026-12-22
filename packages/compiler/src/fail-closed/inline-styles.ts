// Build-time static inline style checker backed by the exact same single-source-of-truth contract
// (`validateInlineStyleEntry`, `validateInlineStyleKey`, `parseCssInlineString`, `BAKE_CSS_SUPPORTED_PROPS`)
// used by `@bake-native/core`'s native Signal style encoder (`style-keys.js` + `extra-css.js`).

import {
  BAKE_CSS_SUPPORTED_PROPS,
  parseCssInlineString,
  validateInlineStyleEntry,
  validateInlineStyleKey,
} from '@bake-native/core/host';
import { lit, literalPrefix } from './ast-utils.ts';

export interface InlineStyleFinding {
  id: 'inline-style-property' | 'inline-style-unencodable' | 'inline-style-value';
  subject: string;
  message: string;
  start: number;
}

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
  if (n.type === 'Identifier') {
    if (n.name === 'undefined') return { known: true, value: undefined };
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

function collectBranches(node: any, resolve?: (expr: any) => any[], seen = new Set<any>()): any[] {
  const n = unwrapExpr(node);
  if (!n || seen.has(n)) return [];
  seen.add(n);
  if (n.type === 'ConditionalExpression') {
    return [...collectBranches(n.consequent, resolve, seen), ...collectBranches(n.alternate, resolve, seen)];
  }
  if (n.type === 'LogicalExpression') {
    if (n.operator === '&&') return collectBranches(n.right, resolve, seen);
    if (n.operator === '||' || n.operator === '??') {
      return [...collectBranches(n.left, resolve, seen), ...collectBranches(n.right, resolve, seen)];
    }
  }
  if (resolve) {
    const resolved = resolve(n);
    if (resolved && resolved.length) {
      const out: any[] = [];
      for (const item of resolved) {
        const u = unwrapExpr(item);
        if (!u) continue;
        if (u !== n && !seen.has(u) && (u.type === 'ConditionalExpression' || u.type === 'LogicalExpression')) {
          out.push(...collectBranches(u, resolve, seen));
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

/**
 * Inspect an inline `style` AST node (object literal, style array, CSS string literal,
 * conditional/logical expression, or Pressable/Octane getter function) and return every
 * unsupported or unencodable inline declaration according to `@bake-native/core`'s single
 * source of truth.
 */
export function inlineStyleIssues(node: any, opts?: { resolve?: (expr: any) => any[] }): InlineStyleFinding[] {
  const out: InlineStyleFinding[] = [];
  const seenNodes = new Set<any>();
  const seenFindings = new Set<string>();

  const pushFinding = (diag: { id: InlineStyleFinding['id']; key: string; message: string }, start: number) => {
    const dedup = `${start}:${diag.id}:${diag.key}:${diag.message}`;
    if (seenFindings.has(dedup)) return;
    seenFindings.add(dedup);
    out.push({ id: diag.id, subject: diag.key, message: diag.message, start });
  };

  const checkProp = (rawKey: string, valNode: any, start: number) => {
    const branches = collectBranches(valNode, opts?.resolve);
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

  const visitStyleExpr = (expr: any) => {
    const n = unwrapExpr(expr);
    if (!n || seenNodes.has(n)) return;
    seenNodes.add(n);

    if (n.type === 'Literal' || (n.type === 'TemplateLiteral' && !n.expressions.length)) {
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
        if (p.type !== 'Property' || p.computed) continue;
        const rawKey = p.key.type === 'Identifier' ? p.key.name : lit(p.key);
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

    if (n.type === 'ConditionalExpression') {
      visitStyleExpr(n.consequent);
      visitStyleExpr(n.alternate);
      return;
    }

    if (n.type === 'LogicalExpression') {
      if (n.operator === '&&') visitStyleExpr(n.right);
      else if (n.operator === '||' || n.operator === '??') {
        visitStyleExpr(n.left);
        visitStyleExpr(n.right);
      }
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

    if (opts?.resolve) {
      for (const resolved of opts.resolve(n)) {
        if (resolved && resolved !== n) visitStyleExpr(resolved);
      }
    }
  };

  visitStyleExpr(node);
  return out;
}
