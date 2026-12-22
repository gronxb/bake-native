import { createRequire } from 'node:module';
import { columnPrimitive, flexUtility, migrationDefaults } from '../packages/cli/src/migrate-defaults.ts';

const { parseSync } = createRequire(new URL('../packages/compiler/package.json', import.meta.url))('@tsrx/oxc/parser');

export const FLEX_RULE = 'explicit-flex-direction';
export const FLEX_FIX =
  'View, Pressable and ScrollView default to column. Pair flex or inline-flex with flex-row, flex-col or their reverse variants.';

const DISPLAY = 1;
const DIRECTION = 2;
const INLINE = 4;

// Track the possible combinations separately so a direction on one branch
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
      let state = 0;
      for (const token of value.split(/\s+/)) {
        const utility = flexUtility(token);
        if (utility?.display) state |= utility.display === 'inline-flex' ? INLINE : DISPLAY;
        if (utility?.flexDirection) state |= DIRECTION;
      }
      return [state];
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

function setsDirection(style: any): boolean {
  switch (style?.type) {
    case 'ObjectExpression':
      return style.properties.some((p: any) => {
        const key = p.key?.name ?? p.key?.value;
        if (key !== 'flexDirection' && key !== 'flex-direction') return false;
        return p.value?.name !== 'undefined' && p.value?.value !== null;
      });
    case 'ArrayExpression':
      return style.elements.some(setsDirection);
    case 'ConditionalExpression':
      return setsDirection(style.consequent) && setsDirection(style.alternate);
    default:
      return false;
  }
}

export function findFlexViolations(path: string, source: string) {
  const findings: { rule: string; line: number; column: number; match: string }[] = [];
  if (!/^(examples|packages\/create-bake-app|registry)\/.*\.(jsx?|tsx?|tsrx)$/.test(path)) return findings;
  if (!source.includes('flex') || !source.includes('<')) return findings;
  function visit(node: any) {
    if (!node || typeof node !== 'object') return;
    const tag = node.type === 'JSXOpeningElement' && node.name.name;
    const target = typeof tag === 'string' && columnPrimitive(tag);
    if (target) {
      const style = node.attributes.find((a: any) => a.name?.name === 'style');
      const explicit = setsDirection(style?.value?.expression);
      for (const attr of node.attributes) {
        if (!/^class(Name)?$/.test(attr.name?.name)) continue;
        // A migrated tag no longer identifies its source. Check only the
        // default shared by HTML flex containers, never guess a control type.
        const missing = classes(attr.value).some((state) => {
          if (!(state & (DISPLAY | INLINE))) return false;
          return (
            migrationDefaults('div', {
              target,
              display: state & INLINE ? 'inline-flex' : 'flex',
              authored: explicit || state & DIRECTION ? ['flexDirection'] : [],
            }).flexDirection !== undefined
          );
        });
        if (!missing) continue;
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
