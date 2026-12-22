// What an inline `style` holds, read from its syntax: whether Octane can bind it on a host element, or the
// view has to stay a component.

// A signal, by the name Octane requires where a template binds one.
const signalName = (node: any): boolean =>
  /\$$/.test(
    node?.type === 'Identifier' ? node.name : node?.type === 'MemberExpression' ? (node.property?.name ?? '') : '',
  );

function holdsSignal(node: any): boolean {
  if (node?.type === 'ArrayExpression') return node.elements.some(holdsSignal);
  if (node?.type === 'ObjectExpression') return node.properties.some((p: any) => holdsSignal(p.value));
  // `transform().translate(x$, 0).scale(2)`, and a signal in a text, which the component refuses.
  if (node?.type === 'CallExpression')
    return (
      node.arguments.some(holdsSignal) ||
      (node.callee.object?.type === 'CallExpression' && holdsSignal(node.callee.object))
    );
  if (node?.type === 'TemplateLiteral') return node.expressions.some(signalName);
  if (node?.type === 'BinaryExpression') return signalName(node.left) || signalName(node.right);
  return signalName(node);
}

// Octane knows no signal inside a value, and a signal of a name that is written twice would come back
// over the later one. (lower-views.ts has already kept a style with two names for one side.)
export function needsStyleBinding(properties: any[]): boolean {
  const names = new Set(properties.map((p) => p.key?.name ?? p.key?.value));
  return properties.some((p) => holdsSignal(p.value) && (!signalName(p.value) || names.size < properties.length));
}

// Whether a transform is surely a text, a `transform()` or a signal. Any other value can be steps
// (`[{ scale: s$ }]`), which only the component binds and, on the web, turns into a text.
export function isTransformText(node: any): boolean {
  if (node?.type === 'CallExpression')
    return node.callee.type === 'MemberExpression'
      ? isTransformText(node.callee.object)
      : node.callee.name === 'transform';
  if (node?.type === 'ConditionalExpression')
    return isTransformText(node.consequent) && isTransformText(node.alternate);
  return node?.type === 'Literal' || node?.type === 'TemplateLiteral' || signalName(node);
}
