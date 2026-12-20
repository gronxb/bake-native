import { primitiveName } from '../src/native-primitives.js';

export type PrimitiveUse = { element: any; component: string; hostTag?: string; scoped: boolean };
export type Edit = [start: number, end: number, replacement: string];

export function intrinsicComponent(opening: any): string | undefined {
  return primitiveName(opening.name.name);
}

// Generate fresh bindings once per component. An alias must never refer to a local
// component called Text, View, etc. Keep line numbers intact for AOT diagnostics.
export function aliasEdits(aliases: PrimitiveUse[], code: string, program: any): Edit[] {
  const edits: Edit[] = [];
  const imports = new Map<string, string>();
  let normalize = '';
  for (const { element, component, hostTag, scoped } of aliases) {
    let name = hostTag;
    if (!name) {
      name = imports.get(component) ?? 'Bake' + component;
      if (!imports.has(component)) {
        while (code.includes(name)) name += '_';
        imports.set(component, name);
      }
    }
    const opening = element.openingElement.name;
    edits.push([opening.start, opening.end, name]);
    const closing = element.closingElement?.name;
    if (closing) edits.push([closing.start, closing.end, name]);
    if (!scoped || hostTag) continue;
    // Let Octane resolve style() in the final source. The hashes depend on the
    // positions of the style blocks after our imports and tag edits.
    const attrs = element.openingElement.attributes;
    const attr = attrs.find((a: any) => a.name?.name === 'class' || a.name?.name === 'className');
    if (!attr) {
      if (!attrs.some((a: any) => a.type === 'JSXSpreadAttribute'))
        edits.push([opening.end, opening.end, ' class={style("")}']);
      continue;
    }
    const value = attr.value;
    if (value?.type === 'Literal') {
      const lines = code.slice(value.start, value.end).split('\n').length - 1;
      edits.push([value.start, value.end, '{style(' + JSON.stringify(value.value) + '\n'.repeat(lines) + ')}']);
    } else if (value?.type === 'JSXExpressionContainer') {
      const expr = value.expression;
      if (expr.type === 'CallExpression' && expr.callee.name === 'style') continue;
      // Normalize nullable values, arrays and objects before style() concatenates the scope.
      if (!normalize) {
        normalize = 'bakeNormalizeClass';
        while (code.includes(normalize)) normalize += '_';
      }
      edits.push([value.start + 1, value.start + 1, 'style(' + normalize + '((']);
      edits.push([value.end - 1, value.end - 1, ')))']);
    }
  }
  if (imports.size) {
    const bindings = Array.from(imports, ([component, local]) => component + ' as ' + local);
    const offset = program.body.find((node: any) => !node.directive)?.start ?? 0;
    if (normalize)
      edits.push([offset, offset, `import { normalizeClass as ${normalize} } from "octane/universal/native"; `]);
    edits.push([offset, offset, `import { ${bindings.join(', ')} } from "@bake-native/octane"; `]);
  }
  return edits;
}
