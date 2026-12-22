// Pure build-time warnings for `border-width` / `border-*-width` declared without `border-style`
// (W3C CSS Backgrounds & Borders Level 3 defaults `border-style` to `none`, making the used width 0).
import { VISITOR_KEYS } from './fail-closed/index.ts';

export interface BorderStyleWarning {
  id: 'border-width-without-style';
  file: string;
  line: number;
  column: number;
  subject: string;
  property: string;
  message: string;
}

export interface JsBorderStyleWarning {
  id: 'border-width-without-style';
  start: number;
  subject: string;
  property: string;
  message: string;
}

export interface BorderWarningOptions {
  reactNativeCompat?: boolean;
  globalBorderStyleReset?: boolean;
}

interface CssInput {
  file: string;
  line: number;
  css: string;
}

const CSS_BORDER_WIDTH_SIDE = new Map<string, string | null>([
  ['border-width', null],
  ['border-top-width', 'top'],
  ['border-right-width', 'right'],
  ['border-bottom-width', 'bottom'],
  ['border-left-width', 'left'],
  ['border-block-start-width', 'top'],
  ['border-block-end-width', 'bottom'],
  ['border-inline-start-width', 'left'],
  ['border-inline-end-width', 'right'],
]);

const CSS_BORDER_STYLE_SIDE = new Map<string, string | null>([
  ['border-style', null],
  ['border', null],
  ['border-top-style', 'top'],
  ['border-top', 'top'],
  ['border-right-style', 'right'],
  ['border-right', 'right'],
  ['border-bottom-style', 'bottom'],
  ['border-bottom', 'bottom'],
  ['border-left-style', 'left'],
  ['border-left', 'left'],
  ['border-block-start-style', 'top'],
  ['border-block-start', 'top'],
  ['border-block-end-style', 'bottom'],
  ['border-block-end', 'bottom'],
  ['border-inline-start-style', 'left'],
  ['border-inline-start', 'left'],
  ['border-inline-end-style', 'right'],
  ['border-inline-end', 'right'],
]);

const JS_BORDER_WIDTH_KEYS = new Set([
  'borderWidth',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderStartWidth',
  'borderEndWidth',
]);

const JS_BORDER_STYLE_KEYS = new Set([
  'borderStyle',
  'border',
  'borderTop',
  'borderRight',
  'borderBottom',
  'borderLeft',
]);

function stripCommentsPreserveLines(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
}

function isZeroCssWidth(raw: string): boolean {
  const cleaned = raw
    .replace(/!important\s*$/i, '')
    .trim()
    .toLowerCase();
  if (!cleaned) return true;
  if (/^(?:initial|inherit|unset|revert|revert-layer)$/.test(cleaned)) return true;
  const parts = cleaned.split(/\s+/);
  return parts.every((part) => /^[+-]?(?:0+(?:\.0+)?|\.\0+)(?:px|em|rem|vh|vw|%|pt|cm|mm|in)?$/.test(part));
}

function isUniversalSelector(selector: string): boolean {
  return selector
    .split(',')
    .map((part) => part.trim())
    .some((part) => part === '*' || part === ':where(*)');
}

interface ParsedRule {
  selector: string;
  body: string;
  bodyStart: number;
  inKeyframes: boolean;
  inWebOnly: boolean;
}

function scanCssRules(css: string): ParsedRule[] {
  const clean = stripCommentsPreserveLines(css);
  const rules: ParsedRule[] = [];
  const stack: { kind: 'at' | 'rule'; name: string; keyframes: boolean; webOnly: boolean }[] = [];
  let tokenStart = 0;
  let i = 0;
  const len = clean.length;

  while (i < len) {
    const ch = clean[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i++;
      while (i < len && clean[i] !== quote) {
        if (clean[i] === '\\') i++;
        i++;
      }
      i++;
      continue;
    }
    if (ch === '{') {
      const header = clean.slice(tokenStart, i).trim();
      const parentKf = stack.some((s) => s.keyframes);
      const parentWeb = stack.some((s) => s.webOnly);
      if (header.startsWith('@')) {
        const name = header.slice(1).split(/[\s(]/, 1)[0].toLowerCase();
        const isWebOnly = name === 'supports' && /not\s*\(\s*-bake-native\s*:\s*true\s*\)/i.test(header);
        stack.push({
          kind: 'at',
          name,
          keyframes: parentKf || name === 'keyframes' || name.endsWith('-keyframes'),
          webOnly: parentWeb || isWebOnly,
        });
        tokenStart = i + 1;
        i++;
        continue;
      }
      // Find matching closing brace for a declaration block (skipping nested blocks cleanly).
      let depth = 1;
      let j = i + 1;
      let hasNestedBlock = false;
      while (j < len && depth > 0) {
        const c = clean[j];
        if (c === '"' || c === "'") {
          const q = c;
          j++;
          while (j < len && clean[j] !== q) {
            if (clean[j] === '\\') j++;
            j++;
          }
        } else if (c === '{') {
          depth++;
          hasNestedBlock = true;
        } else if (c === '}') {
          depth--;
        }
        j++;
      }
      const bodyEnd = depth === 0 ? j - 1 : len;
      if (!hasNestedBlock) {
        rules.push({
          selector: header.replace(/\s+/g, ' '),
          body: clean.slice(i + 1, bodyEnd),
          bodyStart: i + 1,
          inKeyframes: parentKf,
          inWebOnly: parentWeb,
        });
        i = bodyEnd + 1;
        tokenStart = i;
        continue;
      }
      stack.push({ kind: 'rule', name: header, keyframes: parentKf, webOnly: parentWeb });
      tokenStart = i + 1;
      i++;
      continue;
    }
    if (ch === '}') {
      stack.pop();
      tokenStart = i + 1;
      i++;
      continue;
    }
    if (ch === ';') {
      tokenStart = i + 1;
      i++;
      continue;
    }
    i++;
  }
  return rules;
}

function parseDeclarations(body: string, bodyStart: number) {
  const decls: { prop: string; value: string; offset: number }[] = [];
  let start = 0;
  for (let i = 0; i <= body.length; i++) {
    if (i === body.length || body[i] === ';') {
      const chunk = body.slice(start, i);
      const colon = chunk.indexOf(':');
      if (colon > 0) {
        const rawProp = chunk.slice(0, colon);
        const prop = rawProp.trim().toLowerCase();
        const value = chunk.slice(colon + 1).trim();
        const leadingWs = rawProp.length - rawProp.trimStart().length;
        if (prop) decls.push({ prop, value, offset: bodyStart + start + leadingWs });
      }
      start = i + 1;
    }
  }
  return decls;
}

function offsetToLineCol(text: string, offset: number, baseLine: number): { line: number; column: number } {
  let line = baseLine;
  let lastNl = -1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === '\n') {
      line++;
      lastNl = i;
    }
  }
  return { line, column: offset - lastNl };
}

/** True when `css` sets a universal `* { border-style: solid; }` reset (e.g. Tailwind Preflight). */
export function hasGlobalBorderStyleReset(css: string): boolean {
  if (!css || !/border-style/i.test(css)) return false;
  for (const rule of scanCssRules(css)) {
    if (rule.inKeyframes || rule.inWebOnly) continue;
    if (!isUniversalSelector(rule.selector)) continue;
    for (const decl of parseDeclarations(rule.body, rule.bodyStart)) {
      if (decl.prop === 'border-style' && !/^(?:none|hidden)\b/i.test(decl.value)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Warn on CSS rules that set non-zero `border-width` / `border-*-width` without a matching
 * `border-style` (or `border` shorthand) when not in `reactNativeCompat` mode and no universal
 * `* { border-style: solid; }` reset applies.
 */
export function cssBorderStyleWarnings(
  sources: readonly CssInput[],
  options: BorderWarningOptions = {},
): BorderStyleWarning[] {
  if (options.reactNativeCompat) return [];
  if (options.globalBorderStyleReset || sources.some((s) => hasGlobalBorderStyleReset(s.css))) {
    return [];
  }
  const warnings: BorderStyleWarning[] = [];
  for (const src of sources) {
    if (!src.css || !/border(?:-[a-z-]+)?-width\s*:/i.test(src.css)) continue;
    for (const rule of scanCssRules(src.css)) {
      if (rule.inKeyframes || rule.inWebOnly || !rule.selector) continue;
      const decls = parseDeclarations(rule.body, rule.bodyStart);
      let hasAllStyle = false;
      const styledSides = new Set<string>();
      const widthDecls: { prop: string; side: string | null; offset: number }[] = [];

      for (const decl of decls) {
        if (CSS_BORDER_STYLE_SIDE.has(decl.prop)) {
          const side = CSS_BORDER_STYLE_SIDE.get(decl.prop)!;
          if (side === null) hasAllStyle = true;
          else styledSides.add(side);
        } else if (CSS_BORDER_WIDTH_SIDE.has(decl.prop) && !isZeroCssWidth(decl.value)) {
          widthDecls.push({ prop: decl.prop, side: CSS_BORDER_WIDTH_SIDE.get(decl.prop)!, offset: decl.offset });
        }
      }
      if (hasAllStyle || widthDecls.length === 0) continue;
      for (const w of widthDecls) {
        if (w.side !== null && styledSides.has(w.side)) continue;
        const pos = offsetToLineCol(src.css, w.offset, src.line);
        warnings.push({
          id: 'border-width-without-style',
          file: src.file,
          line: pos.line,
          column: pos.column,
          subject: rule.selector,
          property: w.prop,
          message:
            `CSS rule "${rule.selector}" sets "${w.prop}" without "border-style"; ` +
            'under W3C CSS defaults no border is drawn and it takes zero space. Add "border-style: solid" (border-width-without-style).',
        });
        break;
      }
    }
  }
  return warnings;
}

function propKeyName(prop: any): string | null {
  if (!prop || prop.type !== 'Property' || prop.computed) return null;
  if (prop.key?.type === 'Identifier') return prop.key.name;
  if (prop.key?.type === 'Literal' && typeof prop.key.value === 'string') return prop.key.value;
  return null;
}

function isZeroJsValue(node: any): boolean {
  if (!node) return false;
  if (node.type === 'Literal') {
    if (typeof node.value === 'number') return node.value === 0;
    if (typeof node.value === 'string') return isZeroCssWidth(node.value);
  }
  return false;
}

function checkStyleObject(obj: any, subject: string, out: JsBorderStyleWarning[], visited: WeakSet<object>): void {
  if (!obj || obj.type !== 'ObjectExpression' || visited.has(obj)) return;
  visited.add(obj);
  let hasBorderStyle = false;
  let firstWidthProp: { name: string; start: number } | null = null;
  for (const prop of obj.properties ?? []) {
    if (prop.type === 'SpreadElement') return;
    const name = propKeyName(prop);
    if (!name) continue;
    if (JS_BORDER_STYLE_KEYS.has(name)) {
      hasBorderStyle = true;
    } else if (JS_BORDER_WIDTH_KEYS.has(name) && !isZeroJsValue(prop.value)) {
      if (!firstWidthProp) firstWidthProp = { name, start: prop.start ?? obj.start ?? 0 };
    }
  }
  if (!hasBorderStyle && firstWidthProp) {
    out.push({
      id: 'border-width-without-style',
      start: firstWidthProp.start,
      subject,
      property: firstWidthProp.name,
      message:
        `${subject} sets "${firstWidthProp.name}" without "borderStyle"; ` +
        'under W3C CSS defaults no border is drawn and it takes zero space. Add "borderStyle: \'solid\'" (CSS: "border-style: solid") (border-width-without-style).',
    });
  }
}

function checkStyleExpr(expr: any, subject: string, out: JsBorderStyleWarning[], visited: WeakSet<object>): void {
  if (!expr) return;
  if (expr.type === 'ObjectExpression') {
    checkStyleObject(expr, subject, out, visited);
  } else if (expr.type === 'ArrayExpression') {
    for (const el of expr.elements ?? []) checkStyleExpr(el, subject, out, visited);
  } else if (expr.type === 'ConditionalExpression') {
    checkStyleExpr(expr.consequent, subject, out, visited);
    checkStyleExpr(expr.alternate, subject, out, visited);
  } else if (expr.type === 'LogicalExpression') {
    checkStyleExpr(expr.right, subject, out, visited);
  }
}

function calleeElementName(call: any): string | null {
  const callee = call.callee;
  if (!callee) return null;
  const name =
    callee.type === 'Identifier'
      ? callee.name
      : callee.type === 'MemberExpression' && !callee.computed && callee.property?.type === 'Identifier'
        ? callee.property.name
        : null;
  if (name === 'jsx' || name === 'jsxs' || name === 'jsxDEV' || name === 'createElement') {
    const tag = call.arguments?.[0];
    if (tag?.type === 'Literal' && typeof tag.value === 'string') return `<${tag.value}>`;
    if (tag?.type === 'Identifier') return `<${tag.name}>`;
    if (tag?.type === 'MemberExpression' && tag.property?.type === 'Identifier') return `<${tag.property.name}>`;
    return 'Element';
  }
  return null;
}

/**
 * Warn on JS/JSX inline style objects and `StyleSheet.create(...)` rules that set non-zero
 * `borderWidth` / `border*Width` without `borderStyle` when not in `reactNativeCompat` mode and
 * no universal CSS `* { border-style: solid; }` reset applies.
 */
export function jsBorderStyleWarnings(program: any, options: BorderWarningOptions = {}): JsBorderStyleWarning[] {
  if (!program || options.reactNativeCompat || options.globalBorderStyleReset) return [];
  const out: JsBorderStyleWarning[] = [];
  const visited = new WeakSet<object>();

  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'CallExpression') {
      // 1. StyleSheet.create({ card: { borderWidth: 1 } })
      if (
        node.callee?.type === 'MemberExpression' &&
        !node.callee.computed &&
        node.callee.property?.type === 'Identifier' &&
        node.callee.property.name === 'create' &&
        node.arguments?.[0]?.type === 'ObjectExpression'
      ) {
        const objName = node.callee.object?.type === 'Identifier' ? node.callee.object.name : 'StyleSheet';
        if (/StyleSheet/i.test(objName)) {
          for (const entry of node.arguments[0].properties ?? []) {
            const key = propKeyName(entry);
            if (key && entry.value?.type === 'ObjectExpression') {
              checkStyleObject(entry.value, `StyleSheet "${key}"`, out, visited);
            }
          }
        }
      }
      // 2. jsx(View, { style: { borderWidth: 1 } }) / createElement(View, { style: ... })
      const elName = calleeElementName(node);
      if (elName && node.arguments?.[1]?.type === 'ObjectExpression') {
        for (const prop of node.arguments[1].properties ?? []) {
          if (propKeyName(prop) === 'style') {
            checkStyleExpr(prop.value, elName, out, visited);
          }
        }
      }
    } else if (node.type === 'JSXOpeningElement') {
      const tag =
        node.name?.type === 'JSXIdentifier'
          ? `<${node.name.name}>`
          : node.name?.type === 'JSXMemberExpression' && node.name.property?.name
            ? `<${node.name.property.name}>`
            : 'Element';
      for (const attr of node.attributes ?? []) {
        if (
          attr.type === 'JSXAttribute' &&
          attr.name?.type === 'JSXIdentifier' &&
          attr.name.name === 'style' &&
          attr.value?.type === 'JSXExpressionContainer'
        ) {
          checkStyleExpr(attr.value.expression, tag, out, visited);
        }
      }
    }

    const keys = VISITOR_KEYS[node.type];
    if (!keys) return;
    for (const k of keys) {
      const child = node[k];
      if (Array.isArray(child)) {
        for (const item of child) walk(item);
      } else if (child && typeof child === 'object') {
        walk(child);
      }
    }
  };

  walk(program);
  return out;
}
