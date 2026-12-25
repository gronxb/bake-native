import { alternatives as sharedAlternatives, bindings, type CallRules, propName } from 'bake-native/compiler';

const nameOf = (node) => node?.name ?? node?.value;
const unwrap = (node) => (node?.type === 'JSXExpressionContainer' ? node.expression : node);

function loc(file, source, offset) {
  const prefix = source.slice(0, offset);
  return { file, line: prefix.split('\n').length, column: offset - prefix.lastIndexOf('\n') };
}

export function rootParams(program, source, rel) {
  const scope = bindings(program);
  const { values } = scope;
  let named, fallback;
  for (const node of program.body) {
    if (node.type === 'ExportDefaultDeclaration') fallback = node.declaration;
    if (node.type !== 'ExportNamedDeclaration') continue;
    const decl = node.declaration;
    if (decl?.id?.name === 'App') named = decl;
    else if (decl?.declarations?.some((v) => v.id.name === 'App')) named = values.get('App');
    for (const spec of node.specifiers) {
      if (nameOf(spec.exported) === 'App') named = values.get(spec.local.name);
      if (nameOf(spec.exported) === 'default') fallback = values.get(spec.local.name);
    }
  }
  let root = named ?? fallback;
  // React.memo and forwardRef preserve the screen's first prop parameter.
  const seen = new Set();
  while (root && !seen.has(root)) {
    seen.add(root);
    if (root.type === 'Identifier') {
      root = values.get(root.name);
      continue;
    }
    if (root.type !== 'CallExpression') break;
    const api = reference(root.callee, scope);
    if (api?.module !== 'react' || !['memo', 'forwardRef'].includes(api.name)) break;
    root = root.arguments[0];
  }
  const p = root?.params?.[0];
  const pattern = p?.type === 'AssignmentPattern' ? p.left : p;
  const keys = (pattern?.properties ?? [])
    .filter((prop) => prop.type === 'Property')
    .map((prop) => ({
      name: propName(prop),
      hasDefault: prop.value.type === 'AssignmentPattern',
      start: prop.start,
    }));
  const at = (offset) => loc(rel, source, offset);
  return { params: { keys }, at, location: at(root?.start ?? 0) };
}

/** The modules that export React's `createElement`: React, and the import source of our JSX. */
const CREATE_ELEMENT_MODULES = new Set(['react', '@bake-native/react']);

/** Whether an import is React's `createElement`. */
export const isCreateElement = (module?: string, name?: string) =>
  name === 'createElement' && CREATE_ELEMENT_MODULES.has(module!);

const isReactModule = (mod?: string) => mod === '@bake-native/react';

function reference(node, scope, seen = new Set()) {
  if (!node || seen.has(node)) return;
  seen.add(node);
  const here = scope.at(node);
  if (node.type === 'Identifier' || node.type === 'JSXIdentifier') {
    return here.imports.get(node.name) ?? reference(here.values.get(node.name), here, seen);
  }
  if (
    node.type === 'CallExpression' &&
    node.callee.name === 'require' &&
    typeof node.arguments[0]?.value === 'string'
  ) {
    return { module: node.arguments[0].value, name: '*' };
  }
  if (node.type === 'SequenceExpression') return reference(node.expressions.at(-1), here, seen);
  if (node.type === 'MemberExpression' || node.type === 'JSXMemberExpression') {
    const owner = reference(node.object, here, seen);
    const key = nameOf(node.property);
    if (owner?.name === '*') return { module: owner.module, name: key === 'default' ? '*' : key };
    if (
      owner?.module === '@bake-native/react/ui' &&
      owner.name === 'Picker' &&
      (!node.computed || node.property.type === 'Literal') &&
      key === 'Item'
    )
      return { module: owner.module, name: 'Picker.Item' };
    if (
      owner?.module === '@bake-native/react/ui/swift-ui' &&
      owner.name === 'ContextMenu' &&
      (!node.computed || node.property.type === 'Literal') &&
      (key === 'Trigger' || key === 'Items' || key === 'Preview')
    )
      return { module: owner.module, name: `ContextMenu${key}` };
    if (isReactModule(owner?.module) && owner.name === 'StyleSheet')
      return { module: owner.module, name: `StyleSheet.${key}` };
  }
}

const styleSheetCall = (ref: any, ...names: string[]) =>
  isReactModule(ref?.module) && names.some((name) => ref.name === 'StyleSheet.' + name);

const callRules = (scope: any): CallRules => ({
  expand(node, choices, includeAbsent) {
    const api = reference(node.callee, scope);
    if (styleSheetCall(api, 'flatten', 'compose')) return node.arguments.flatMap(choices);
    if (api?.module === 'react' && api.name === 'useCallback') return choices(node.arguments[0]);
    if (api?.module === 'react' && api.name === 'useMemo') {
      const fn = node.arguments[0];
      if (fn?.type === 'ArrowFunctionExpression' || fn?.type === 'FunctionExpression') {
        if (fn.body?.type !== 'BlockStatement') return choices(fn.body);
        const returns: any[] = [];
        const collectReturns = (cur: any) => {
          if (!cur?.type) return;
          if (cur.type === 'ReturnStatement') {
            returns.push(cur);
            return;
          }
          if (/^(ArrowFunctionExpression|(Function|Class)(Declaration|Expression))$/.test(cur.type)) return;
          for (const child of Object.values<any>(cur)) {
            if (Array.isArray(child)) {
              for (const item of child) collectReturns(item);
            } else if (child?.type) {
              collectReturns(child);
            }
          }
        };
        collectReturns(fn.body);
        if (includeAbsent && fn.body.body.at(-1)?.type !== 'ReturnStatement') returns.push({ argument: null });
        if (returns.length) return returns.flatMap((r: any) => (r.argument ? choices(r.argument) : [null]));
      }
    }
  },
  object(node) {
    if (styleSheetCall(reference(node.callee, scope), 'create')) return node.arguments[0];
  },
  opaque: (node) => styleSheetCall(reference(node, scope), 'absoluteFill', 'absoluteFillObject'),
});

// Dynamic leaf values are legal: native hosts can update a value of a known supported property.
function alternatives(node: any, scope: any, seen = new Set(), expandArrays = true, includeAbsent = false): any[] {
  return sharedAlternatives(node, scope, { calls: callRules(scope), expandArrays, includeAbsent }, seen);
}

/** `Platform`, as React code imports it. */
const isPlatform = (node: any, scope: any): boolean => {
  const ref = reference(node, scope);
  return ref?.name === 'Platform' && (isReactModule(ref.module) || ref.module === '@bake-native/core');
};

export { isPlatform, nameOf, unwrap, propName, loc, bindings, isReactModule, reference, alternatives };
