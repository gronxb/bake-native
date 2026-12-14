// Header SF Symbol icon validation for non-Apple targets.
import { readCoreJson } from '../package-root.ts';
import { FUNCTION_TYPES, lit } from './ast-utils.ts';
import { deadBranches } from './dead-branches.ts';
import { patternNames } from './scope.ts';

/** The SF Symbol names a Header item may use: name -> { path, segoe } (header-icons.json). */
export const HEADER_ICONS: Record<string, any> = /* @__PURE__ */ (() => readCoreJson('src/header-icons.json').icons)();

/** Targets that draw any SF Symbol themselves. */
const SF_TARGETS = new Set(['ios', 'mac']);
const ITEM_PROPS = new Set(['leftItems', 'rightItems']);

/**
 * `systemImage` names of Header items (`leftItems` / `rightItems`) that have no icon on
 * `target`: [{ id: 'header-icon', ..., start }]. Literal names are checked where the items are
 * written (an array literal in the prop, or a const it names, through conditionals); a name
 * computed at run time is not known at build time and is not checked.
 */
export function headerIconIssues(
  program: any,
  target: string,
): { id: string; subject: string; start: number; message: string }[] {
  if (SF_TARGETS.has(target)) return [];
  const out: { id: string; subject: string; start: number; message: string }[] = [];
  const dead = deadBranches(program);
  const seen = new Set<any>();
  const resolve = (name: string, stack: any[]): any => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const s = stack[i];
      if (FUNCTION_TYPES.has(s.type) && s.params.some((p: any) => patternNames(p).includes(name))) return null;
      const body = s.type === 'Program' || s.type === 'BlockStatement' || s.type === 'StaticBlock' ? s.body : null;
      for (const st of body ?? []) {
        const d = st?.type === 'ExportNamedDeclaration' ? st.declaration : st;
        if (d?.type !== 'VariableDeclaration') continue;
        for (const x of d.declarations) if (x.id.type === 'Identifier' && x.id.name === name) return x.init;
      }
    }
    return null;
  };
  const report = (node: any): void => {
    if (seen.has(node)) return;
    seen.add(node);
    const name = node.type === 'Literal' ? node.value : node.quasis[0].value.cooked;
    if (Object.hasOwn(HEADER_ICONS, name)) return;
    out.push({
      id: 'header-icon',
      subject: name,
      start: node.start,
      message:
        `the SF Symbol \`${name}\` of a Header item is not supported on ${target}: ${target} has no SF Symbols, and ` +
        `@bake-native/core/host (header-icons.json) has no icon for it. Instead: one of its names (${Object.keys(HEADER_ICONS).slice(0, 8).join(', ')}, ...), ` +
        `or a \`title\` without \`systemImage\` (header-icon).`,
    });
  };
  const names = (n: any, stack: any[], depth: number): void => {
    if (!n || depth > 16) return;
    if (typeof lit(n) === 'string') return report(n);
    if (n.type === 'ConditionalExpression') {
      names(n.consequent, stack, depth + 1);
      names(n.alternate, stack, depth + 1);
    } else if (n.type === 'LogicalExpression') {
      names(n.left, stack, depth + 1);
      names(n.right, stack, depth + 1);
    } else if (n.type === 'Identifier') names(resolve(n.name, stack), stack, depth + 1);
  };
  const items = (n: any, stack: any[], depth: number): void => {
    if (!n || depth > 16) return;
    switch (n.type) {
      case 'ArrayExpression':
        for (const e of n.elements) items(e?.type === 'SpreadElement' ? e.argument : e, stack, depth + 1);
        return;
      case 'ConditionalExpression':
        items(n.consequent, stack, depth + 1);
        items(n.alternate, stack, depth + 1);
        return;
      case 'LogicalExpression':
        items(n.left, stack, depth + 1);
        items(n.right, stack, depth + 1);
        return;
      case 'Identifier':
        items(resolve(n.name, stack), stack, depth + 1);
        return;
      case 'ObjectExpression':
        for (const p of n.properties) {
          if (p.type === 'Property' && !p.computed && (p.key.name ?? lit(p.key)) === 'systemImage')
            names(p.value, stack, depth + 1);
        }
    }
  };
  const stack: any[] = [];
  const walk = (node: any): void => {
    if (!node || typeof node.type !== 'string' || dead.has(node)) return;
    if (
      node.type === 'ArrayExpression' &&
      node.elements.length === 3 &&
      lit(node.elements[0]) === 'set' &&
      ITEM_PROPS.has(lit(node.elements[1]))
    ) {
      items(node.elements[2], stack, 0);
    } else if (node.type === 'Property' && !node.computed && ITEM_PROPS.has(node.key.name ?? lit(node.key))) {
      items(node.value, stack, 0);
    }
    stack.push(node);
    for (const k in node) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      const v = node[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v.type === 'string') walk(v);
    }
    stack.pop();
  };
  walk(program);
  return out;
}
