import { primitiveName } from '../src/native-primitives.js';

export type PrimitiveUse = { element: any; component: string; hostTag?: string; scoped: boolean };
export type Edit = [start: number, end: number, replacement: string];

export function intrinsicComponent(opening: any): string | undefined {
  return primitiveName(opening.name.name);
}

export function isClassPropName(name: string): boolean {
  return name === 'class' || name === 'className' || name.endsWith('Class') || name.endsWith('ClassName');
}

// Generate fresh bindings once per component. An alias must never refer to a local
// component called Text, View, etc. Keep line numbers intact for AOT diagnostics.
export function aliasEdits(aliases: PrimitiveUse[], code: string, program: any, scopedElements: any[] = []): Edit[] {
  const edits: Edit[] = [];
  const imports = new Map<string, string>();
  let normalize = '';
  const getNormalize = () => {
    if (!normalize) {
      normalize = 'bakeNormalizeClass';
      while (code.includes(normalize)) normalize += '_';
    }
    return normalize;
  };
  const wrapClassAttr = (attr: any) => {
    const value = attr.value;
    if (value?.type === 'Literal' && typeof value.value === 'string') {
      const lines = code.slice(value.start, value.end).split('\n').length - 1;
      edits.push([value.start, value.end, '{style(' + JSON.stringify(value.value) + '\n'.repeat(lines) + ')}']);
    } else if (value?.type === 'JSXExpressionContainer') {
      const expr = value.expression;
      if (!expr || expr.type === 'JSXEmptyExpression') return;
      if (expr.type === 'CallExpression' && expr.callee.name === 'style') return;
      // Normalize nullable values, arrays and objects before style() concatenates the scope.
      const helper = getNormalize();
      edits.push([value.start + 1, value.start + 1, 'style(' + helper + '((']);
      edits.push([value.end - 1, value.end - 1, ')))']);
    }
  };
  const scopeClass = (element: any) => {
    // Let Octane resolve style() in the final source. The hashes depend on the
    // positions of the style blocks after our imports and tag edits.
    const opening = element.openingElement.name;
    const attrs = element.openingElement.attributes;
    let hasPrimaryClass = false;
    for (const attr of attrs) {
      if (attr.type !== 'JSXAttribute' || attr.name?.type !== 'JSXIdentifier') continue;
      const name = attr.name.name;
      if (name === 'class' || name === 'className') hasPrimaryClass = true;
      if (isClassPropName(name)) wrapClassAttr(attr);
    }
    if (!hasPrimaryClass && !attrs.some((a: any) => a.type === 'JSXSpreadAttribute')) {
      edits.push([opening.end, opening.end, ' class={style("")}']);
    }
  };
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
    scopeClass(element);
  }
  for (const element of scopedElements) scopeClass(element);
  if (imports.size || normalize) {
    const offset = program.body.find((node: any) => !node.directive)?.start ?? 0;
    if (normalize)
      edits.push([offset, offset, `import { normalizeClass as ${normalize} } from "octane/universal/native"; `]);
    if (imports.size) {
      const bindings = Array.from(imports, ([component, local]) => component + ' as ' + local);
      edits.push([offset, offset, `import { ${bindings.join(', ')} } from "@bake-native/octane"; `]);
    }
  }
  return edits;
}
