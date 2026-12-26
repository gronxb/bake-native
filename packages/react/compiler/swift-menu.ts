import { nameOf } from './source-bindings.ts';

/**
 * The `systemImage` of a SwiftUI `Menu` that also has a `<Menu.Label>` written in it: the label replaces the symbol,
 * so nothing would show it. `resolve` names what an element or a `createElement` call makes.
 */
export function hiddenMenuSymbol(attributes: any[], resolve: (node: any) => string | undefined): any {
  const symbol = attributes.find((a) => a.name === 'systemImage');
  if (!symbol || (symbol.value?.type === 'Identifier' && symbol.value.name === 'undefined')) return;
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
  return attributes.some((a) => a.name === 'children' && isLabel(a.value)) ? symbol.node : undefined;
}
