// A DOM event handler can be used as a value handler only when the event
// itself does not escape. Keep arbitrary expressions for manual review.
export function valueHandler(attr: any, field: 'checked' | 'value') {
  const fn = attr?.value?.expression;
  if (fn?.type !== 'ArrowFunctionExpression' || fn.async) return;
  if (!fn.params.length) return attr.value;
  const [param] = fn.params;
  const call = fn.body;
  if (
    fn.params.length !== 1 ||
    param.type !== 'Identifier' ||
    call.type !== 'CallExpression' ||
    call.optional ||
    call.callee.type !== 'Identifier' ||
    call.arguments.length !== 1 ||
    call.callee.name === param.name
  )
    return;
  const [arg] = call.arguments;
  const member = (node: any, key: string) =>
    node?.type === 'MemberExpression' && !node.computed && !node.optional && node.property.name === key;
  if (member(arg, field) && member(arg.object, 'target') && arg.object.object.name === param.name) return call.callee;
}

export function pickerItems(children: any[], source: string) {
  const items: { node: any; text: string }[] = [];
  for (const node of children) {
    if (node.type === 'JSXText' && !node.value.trim()) continue;
    const opening = node.openingElement;
    if (opening?.name.name !== 'option' || opening.attributes.length !== 1 || node.children.length !== 1) return;
    const [value] = opening.attributes;
    const [label] = node.children;
    if (
      value.name?.name !== 'value' ||
      typeof value.value?.value !== 'string' ||
      label.type !== 'JSXText' ||
      /["&\r\n]/.test(label.value)
    )
      return;
    items.push({
      node,
      text: '<Picker.Item ' + source.slice(value.start, value.end) + ' label="' + label.value + '" />',
    });
  }
  return items.length ? items : undefined;
}

// Only unwrap a label when a single control has an unambiguous accessible name.
export function labelledControl(node: any) {
  const controls = node.children.filter((child: any) =>
    ['input', 'select', 'textarea'].includes(child.openingElement?.name.name),
  );
  if (controls.length !== 1) return;
  const [control] = controls;
  const attrs = control.openingElement.attributes;
  if (attrs.some((attr: any) => ['aria-label', 'aria-labelledby', 'accessibilityLabel'].includes(attr.name?.name)))
    return { control };
  const siblings = node.children.filter(
    (child: any) => child !== control && (child.type !== 'JSXText' || child.value.trim()),
  );
  if (siblings.length !== 1) return;
  const [sibling] = siblings;
  const label =
    sibling.openingElement?.name.name === 'span' && sibling.children.length === 1 ? sibling.children[0] : sibling;
  const value = label.type === 'JSXText' ? label.value : label.expression?.value;
  if (typeof value === 'string' && value.trim() && !/["&\r\n]/.test(value)) return { control, name: value.trim() };
}

// A single state slot cannot represent controls in a loop or a conditional
// subtree. Only walk unconditional JSX children of a component render.
export function staticControls(program: any) {
  const slots = new Map<object, number>();
  function collect(node: any, start: number) {
    if (node.type !== 'JSXElement') return;
    const tag = node.openingElement.name.name;
    if (tag === 'input' || tag === 'select') slots.set(node, start);
    else if (/^[a-z]/.test(tag)) for (const child of node.children) collect(child, start);
  }
  if (
    program.body.some(
      (node: any) =>
        node.type === 'ImportDeclaration' &&
        node.source.value === 'octane' &&
        node.specifiers.some((spec: any) => spec.imported?.name === 'useState' && spec.local.name === 'useState'),
    )
  ) {
    for (const node of program.body) {
      const render = (node.declaration ?? node).body?.render;
      if (render) collect(render, render.start);
    }
  }
  return slots;
}
