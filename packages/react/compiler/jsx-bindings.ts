// @ts-ignore -- the compiler entry is built from the CLI without declaration files.
import { parseSync, patternNames } from 'bake-native/compiler';
import type { namespaceLookup } from './namespace-exports.ts';

const nameOf = (node) => node?.name ?? node?.value;

// Imports and constants resolve where the expression is declared. A prop, destructured
// parameter or local mutable binding shadows an outer constant even before its first use.
export function bindings(program: any, members?: any[]) {
  const frames = new WeakMap();
  const frame = (parent) => ({ parent, names: new Map(), resolved: null });
  const root = frame(null);
  function scan(node, local, fn) {
    if (!node?.type) return;
    const functionNode = ['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration'].includes(node.type);
    if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') {
      if (node.id) local.names.set(node.id.name, { value: node });
    }
    if (functionNode) {
      local = fn = frame(local);
      if (node.id) local.names.set(node.id.name, { value: node });
      for (const param of node.params) for (const name of patternNames(param)) local.names.set(name, { param: true });
    } else if (
      ['BlockStatement', 'CatchClause', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'SwitchStatement'].includes(
        node.type,
      )
    ) {
      local = frame(local);
      if (node.param) for (const name of patternNames(node.param)) local.names.set(name, null);
    }
    frames.set(node, local);
    if (node.type === 'JSXMemberExpression' || node.type === 'MemberExpression') members?.push(node);
    if (node.type === 'ImportDeclaration') {
      for (const spec of node.specifiers)
        local.names.set(spec.local.name, {
          imported: {
            module: node.source.value,
            name: nameOf(spec.imported) ?? '*',
            defaultImport: spec.type === 'ImportDefaultSpecifier',
          },
        });
    }
    if (node.type === 'VariableDeclaration') {
      const defined = node.kind === 'var' ? fn : local;
      for (const d of node.declarations)
        for (const name of patternNames(d.id)) {
          defined.names.set(name, node.kind === 'const' && d.id.type === 'Identifier' ? { value: d.init } : null);
        }
    }
    for (const child of Object.values<any>(node)) {
      if (Array.isArray(child)) for (const n of child) scan(n, local, fn);
      else if (child?.type) scan(child, local, fn);
    }
  }
  scan(program, root, root);
  function resolveFrame(f) {
    if (f.resolved) return f.resolved;
    const parent = f.parent && resolveFrame(f.parent);
    const values = new Map(parent?.values),
      imports = new Map(parent?.imports),
      params = new Set(parent?.params);
    for (const [name, decl] of f.names) {
      if (decl?.value) values.set(name, decl.value);
      else values.delete(name);
      if (decl?.imported) imports.set(name, decl.imported);
      else imports.delete(name);
      if (decl?.param) params.add(name);
      else params.delete(name);
    }
    f.resolved = { values, imports, params, at: (node) => resolveFrame(frames.get(node) ?? f) };
    return f.resolved;
  }
  return resolveFrame(root);
}

export const isReactModule = (mod?: string) => mod === '@bake-native/react';

export function reference(node, scope, seen = new Set()) {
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
    if (node.computed && node.property.type !== 'Literal') return;
    if (owner?.members?.has(key)) return owner.members.get(key);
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

export const functionOrClass = (node) =>
  /^(ArrowFunctionExpression|(Function|Class)(Declaration|Expression))$/.test(node?.type);

export function componentValue(tag, scope) {
  if (!tag) return false;
  if (functionOrClass(tag)) return true;
  const factory = tag.type === 'CallExpression' && reference(tag.callee, scope);
  return (
    (isReactModule(factory?.module) && factory.name === 'defineCustomView') ||
    (factory?.module === 'react' && ['memo', 'forwardRef', 'lazy', 'createContext'].includes(factory.name))
  );
}

export async function namespaceScope(file: string, source: string, lookup: ReturnType<typeof namespaceLookup>) {
  if (!source.includes('import') || (!source.includes('.') && !source.includes('['))) return;
  const { program } = parseSync(file, source);
  const members: any[] = [];
  const index = bindings(program, members);
  const pending: Promise<void>[] = [];
  for (const node of members) {
    if (node.computed && node.property.type !== 'Literal') continue;
    const owner = reference(node.object, index);
    const key = nameOf(node.property);
    if (!owner || owner.name === '*' || reference(node, index)) continue;
    pending.push(
      lookup(file, owner.module, owner.name, key).then((member) => {
        if (member) (owner.members ??= new Map()).set(key, member);
      }),
    );
  }
  await Promise.all(pending);
  return { program, index, dependsOnExports: pending.length > 0 };
}
