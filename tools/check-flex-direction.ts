import { createRequire } from 'node:module';

const { parseSync } = createRequire(new URL('../packages/compiler/package.json', import.meta.url))('@tsrx/oxc/parser');

export const FLEX_RULE = 'explicit-flex-direction';
export const FLEX_FIX =
  'View, Pressable and ScrollView default to column. Pair flex or inline-flex with flex-row, flex-col or their reverse variants.';

const DISPLAY = 1;
const DIRECTION = 2;

// Track the four possible combinations separately so a direction on one branch
// cannot hide a missing direction on another. Combine arguments to cn together.
function classes(node: any): number[] {
  if (!node) return [0];
  switch (node.type) {
    case 'JSXExpressionContainer':
      return classes(node.expression);
    case 'TemplateElement':
    case 'Literal': {
      const value = node.value?.cooked ?? node.value;
      if (typeof value !== 'string') return [0];
      const tokens = value.split(/\s+/);
      const display = tokens.some((t) => /^(inline-)?flex$/.test(t));
      const direction = tokens.some((t) => /^flex-(row|col)(-reverse)?$/.test(t));
      return [(display ? DISPLAY : 0) | (direction ? DIRECTION : 0)];
    }
    case 'ConditionalExpression':
      return [...new Set([...classes(node.consequent), ...classes(node.alternate)])];
    case 'LogicalExpression':
      return [...new Set([...(node.operator === '&&' ? [0] : classes(node.left)), ...classes(node.right)])];
    case 'CallExpression':
    case 'ArrayExpression':
    case 'TemplateLiteral': {
      const parts = node.arguments ?? node.elements ?? [...node.quasis, ...node.expressions];
      let states = [0];
      for (const part of parts) {
        const next = classes(part);
        states = [...new Set(states.flatMap((a) => next.map((b) => a | b)))];
      }
      return states;
    }
    default:
      return [0];
  }
}

export function findFlexViolations(path: string, source: string) {
  const findings: { rule: string; line: number; column: number; match: string }[] = [];
  if (!/^(examples|packages\/create-bake-app|registry)\/.*\.(jsx?|tsx?|tsrx)$/.test(path)) return findings;
  if (!source.includes('flex') || !/<(View|view|Pressable|pressable|ScrollView|scroll-view)\b/.test(source))
    return findings;
  function visit(node: any) {
    if (!node || typeof node !== 'object') return;
    if (
      node.type === 'JSXOpeningElement' &&
      /^(View|view|Pressable|pressable|ScrollView|scroll-view)$/.test(node.name.name)
    ) {
      for (const attr of node.attributes) {
        if (!/^class(Name)?$/.test(attr.name?.name) || !classes(attr.value).includes(DISPLAY)) continue;
        const prefix = source.slice(0, attr.start);
        findings.push({
          rule: FLEX_RULE,
          line: prefix.split('\n').length,
          column: attr.start - prefix.lastIndexOf('\n'),
          match: attr.name.name,
        });
      }
    }
    for (const child of Object.values(node)) visit(child);
  }
  const parsed = parseSync(path.replace(/\.([jt])s$/, '.$1sx'), source);
  visit(parsed.program);
  return findings;
}
