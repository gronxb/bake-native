import { nameOf } from './source-bindings.ts';

type Issue = { subject: 'label' | 'systemImage'; node?: any };

/**
 * What is wrong with a SwiftUI `Menu` that has a `<Menu.Label>` written in it (`MENU_WITH_LABEL`): it has no `label`
 * for a name, or a `systemImage` that nothing shows. `resolve` names what an element or a `createElement` call makes.
 */
export function menuLabelIssues(props: any[], resolve: (node: any) => string | undefined): Issue[] {
  const isLabel = (node: any): boolean => {
    switch (node?.type) {
      case 'JSXElement':
        return resolve(node.openingElement.name) === 'MenuLabel';
      case 'JSXFragment':
        return node.children.some(isLabel);
      case 'JSXExpressionContainer':
        return isLabel(node.expression);
      case 'LogicalExpression':
        return isLabel(node.right);
      case 'ConditionalExpression':
        return isLabel(node.consequent) || isLabel(node.alternate);
      case 'ArrayExpression':
        return node.elements.some(isLabel);
      case 'CallExpression':
        return (
          ['createElement', 'jsx', 'jsxs'].includes(nameOf(node.callee)) && resolve(node.arguments[0]) === 'MenuLabel'
        );
      default:
        return false;
    }
  };
  if (!props.some((p) => p.name === 'children' && isLabel(p.value))) return [];
  const issues: Issue[] = [];
  const symbol = props.find((p) => p.name === 'systemImage');
  if (symbol && !isUndefined(symbol.value)) issues.push({ subject: 'systemImage', node: symbol.node });
  // The build cannot see what a spread brings.
  const label = props.findLast((p) => p.name === 'label');
  if (label ? isEmptyText(label.value) : props.every((p) => p.name))
    issues.push({ subject: 'label', node: label?.node });
  return issues;
}

const isUndefined = (value: any) => value?.type === 'Identifier' && value.name === 'undefined';

/** Whether a value is written as no text at all. */
function isEmptyText(value: any): boolean {
  if (isUndefined(value)) return true;
  if (value?.type === 'TemplateLiteral') return !value.expressions.length && !value.quasis[0].value.cooked.trim();
  return value?.type === 'Literal' && (typeof value.value !== 'string' || !value.value.trim());
}
