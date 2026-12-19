import { fileURLToPath } from 'node:url';
import { primitiveName } from '../src/native-primitives.js';

export type PrimitiveUse = { element: any; component: string };
export type Edit = [start: number, end: number, replacement: string];

// A typed HTML input (including range and checkbox) keeps its DOM events and value semantics.
export function intrinsicComponent(opening: any): string | undefined {
  const name = opening.name.name;
  if (
    name === 'input' &&
    opening.attributes.some((attr: any) => ['type', 'onInput', 'checked', 'onChangeCapture'].includes(attr.name?.name))
  )
    return;
  return primitiveName(name);
}

function componentModule(component: string) {
  if (component === 'Slider') return '@bake-native/octane/ui';
  if (component === 'BakeWebView') {
    // A private renderer module, shipped in src/ alongside the compiled adapter in dist/.
    return fileURLToPath(new URL('../src/web-view.tsrx', import.meta.url)).replaceAll('\\', '/');
  }
  return '@bake-native/octane';
}

// Generate fresh bindings once per component. An alias must never refer to a local
// component called Text, View, etc. Keep line numbers intact for AOT diagnostics.
export function aliasEdits(aliases: PrimitiveUse[], code: string, program: any): Edit[] {
  const edits: Edit[] = [];
  const imports = new Map<string, string>();
  for (const { element, component } of aliases) {
    let name = 'svg';
    if (component !== 'Svg') {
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
  }
  if (imports.size) {
    const byModule = new Map<string, string[]>();
    for (const [component, local] of imports) {
      const source = componentModule(component);
      const bindings = byModule.get(source) ?? [];
      bindings.push(component + ' as ' + local);
      byModule.set(source, bindings);
    }
    const offset = program.body.find((node: any) => !node.directive)?.start ?? 0;
    for (const [source, bindings] of byModule) {
      edits.push([offset, offset, `import { ${bindings.join(', ')} } from ${JSON.stringify(source)}; `]);
    }
  }
  return edits;
}
