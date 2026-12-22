import { pressableDisplayWarning } from '@bake-native/core/host';

export interface PressableDisplayWarning {
  start: number;
  display: string;
  message: string;
}

function staticKeyName(prop: any): string | undefined {
  if (!prop || prop.type !== 'Property') return undefined;
  if (!prop.computed && prop.key?.type === 'Identifier') return prop.key.name;
  if (prop.key?.type === 'Literal' && typeof prop.key.value === 'string') return prop.key.value;
  return undefined;
}

function staticStringLiterals(node: any, out: { start: number; value: string }[], seen: Set<any>): void {
  if (!node || typeof node !== 'object' || seen.has(node)) return;
  seen.add(node);
  if (node.type === 'JSXExpressionContainer') {
    staticStringLiterals(node.expression, out, seen);
    return;
  }
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'ParenthesizedExpression'
  ) {
    staticStringLiterals(node.expression, out, seen);
    return;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') {
    out.push({ start: node.start ?? 0, value: node.value });
    return;
  }
  if (node.type === 'TemplateLiteral' && node.expressions?.length === 0 && node.quasis?.length === 1) {
    const raw = node.quasis[0]?.value?.cooked ?? node.quasis[0]?.value?.raw;
    if (typeof raw === 'string') out.push({ start: node.start ?? 0, value: raw });
    return;
  }
  if (node.type === 'ConditionalExpression') {
    staticStringLiterals(node.consequent, out, seen);
    staticStringLiterals(node.alternate, out, seen);
    return;
  }
  if (node.type === 'LogicalExpression') {
    staticStringLiterals(node.left, out, seen);
    staticStringLiterals(node.right, out, seen);
  }
}

function collectDisplayStringsFromStyleExpr(node: any, out: { start: number; value: string }[], seen: Set<any>): void {
  if (!node || typeof node !== 'object' || seen.has(node)) return;
  seen.add(node);
  if (node.type === 'JSXExpressionContainer') {
    collectDisplayStringsFromStyleExpr(node.expression, out, seen);
    return;
  }
  if (
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'ParenthesizedExpression'
  ) {
    collectDisplayStringsFromStyleExpr(node.expression, out, seen);
    return;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') {
    for (const match of node.value.matchAll(/(?:^|;)\s*display\s*:\s*([^;!]+)/gi)) {
      const val = match[1].trim();
      if (val) out.push({ start: node.start ?? 0, value: val });
    }
    return;
  }
  if (node.type === 'ObjectExpression') {
    for (const prop of node.properties ?? []) {
      if (prop.type === 'SpreadElement') {
        collectDisplayStringsFromStyleExpr(prop.argument, out, seen);
      } else if (staticKeyName(prop) === 'display') {
        staticStringLiterals(prop.value, out, seen);
      }
    }
    return;
  }
  if (node.type === 'ArrayExpression') {
    for (const el of node.elements ?? []) {
      if (el?.type === 'SpreadElement') collectDisplayStringsFromStyleExpr(el.argument, out, seen);
      else collectDisplayStringsFromStyleExpr(el, out, seen);
    }
    return;
  }
  if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') {
    if (node.body?.type === 'BlockStatement') {
      for (const stmt of node.body.body ?? []) {
        if (stmt?.type === 'ReturnStatement') collectDisplayStringsFromStyleExpr(stmt.argument, out, seen);
      }
    } else {
      collectDisplayStringsFromStyleExpr(node.body, out, seen);
    }
    return;
  }
  if (node.type === 'ConditionalExpression') {
    collectDisplayStringsFromStyleExpr(node.consequent, out, seen);
    collectDisplayStringsFromStyleExpr(node.alternate, out, seen);
    return;
  }
  if (node.type === 'LogicalExpression') {
    collectDisplayStringsFromStyleExpr(node.left, out, seen);
    collectDisplayStringsFromStyleExpr(node.right, out, seen);
  }
}

/**
 * Inspect a JSX `<Pressable>` / `<pressable>` opening element for static `display` declarations
 * that trigger HTML `<button>` block-axis centering on web.
 */
export function pressableStyleDisplayWarnings(openingElement: any): PressableDisplayWarning[] {
  const attrs = openingElement?.attributes;
  if (!Array.isArray(attrs) || attrs.length === 0) return [];
  const raw: { start: number; value: string }[] = [];
  const seen = new Set<any>();
  for (const attr of attrs) {
    if (attr?.type === 'JSXAttribute' && attr.name?.name === 'style') {
      collectDisplayStringsFromStyleExpr(attr.value, raw, seen);
    } else if (attr?.type === 'JSXSpreadAttribute' && attr.argument?.type === 'ObjectExpression') {
      for (const prop of attr.argument.properties ?? []) {
        if (staticKeyName(prop) === 'style') collectDisplayStringsFromStyleExpr(prop.value, raw, seen);
      }
    }
  }
  const out: PressableDisplayWarning[] = [];
  for (const item of raw) {
    const message = pressableDisplayWarning(item.value);
    if (message) {
      out.push({
        start: item.start || openingElement.start || 0,
        display: item.value.trim().toLowerCase(),
        message,
      });
    }
  }
  return out;
}
