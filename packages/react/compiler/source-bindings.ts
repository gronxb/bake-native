import { patternNames } from 'bake-native/compiler';

const nameOf = (node) => node?.name ?? node?.value;
const unwrap = (node) => (node?.type === 'JSXExpressionContainer' ? node.expression : node);
const propName = (node) => (node.computed && node.key.type !== 'Literal' ? undefined : nameOf(node.key));

function loc(file, source, offset) {
  const prefix = source.slice(0, offset);
  return { file, line: prefix.split('\n').length, column: offset - prefix.lastIndexOf('\n') };
}

// Imports and constants resolve where the expression is declared. A prop, destructured
// parameter or local mutable binding shadows an outer constant even before its first use.
function bindings(program: any) {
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
    f.resolved = {
      values, imports, params,
      has: (name: string) => f.names.has(name) || !!parent?.has(name),
      at: (node) => resolveFrame(frames.get(node) ?? f),
    };
    return f.resolved;
  }
  return resolveFrame(root);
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

// Follow static style objects, their conditional/array composition and StyleSheet.create keys.
// Dynamic leaf values are legal: native hosts can update a value of a known supported property.
function alternatives(node, scope, seen = new Set(), expandArrays = true, includeAbsent = false) {
  const { values } = scope.at(node);
  if (!node || seen.has(node)) return [null];
  const next = new Set(seen).add(node);
  const choices = (child) => alternatives(child, scope, next, expandArrays, includeAbsent);
  if (['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ParenthesizedExpression'].includes(node.type))
    return choices(node.expression);
  if (node.type === 'Identifier' && values.has(node.name)) return choices(values.get(node.name));
  if (node.type === 'ConditionalExpression') return [...choices(node.consequent), ...choices(node.alternate)];
  if (node.type === 'LogicalExpression') {
    // A falsy spread preserves earlier handlers, even when reached through a field or hook.
    if (node.operator === '&&') return includeAbsent ? [null, ...choices(node.right)] : choices(node.right);
    return [...choices(node.left), ...choices(node.right)];
  }
  if (expandArrays && node.type === 'ArrayExpression') return node.elements.flatMap(choices);
  if (node.type === 'CallExpression') {
    const api = reference(node.callee, scope);
    if (isReactModule(api?.module) && ['StyleSheet.flatten', 'StyleSheet.compose'].includes(api.name)) {
      return node.arguments.flatMap(choices);
    }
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
        if (returns.length) return returns.flatMap((r) => (r.argument ? choices(r.argument) : [null]));
      }
    }
  }
  if (node.type === 'MemberExpression') {
    const ref = reference(node, scope);
    if (
      isReactModule(ref?.module) &&
      (ref.name === 'StyleSheet.absoluteFill' || ref.name === 'StyleSheet.absoluteFillObject')
    ) {
      return [node];
    }
    const objects = choices(node.object);
    return objects.flatMap((obj) => {
      const api = obj?.type === 'CallExpression' ? reference(obj.callee, scope) : null;
      const object = isReactModule(api?.module) && api.name === 'StyleSheet.create' ? obj.arguments[0] : obj;
      const key = node.computed ? node.property.value : node.property.name;
      const field = object?.properties?.find((p) => p.type === 'Property' && propName(p) === key);
      return field ? choices(field.value) : [node];
    });
  }
  return [node];
}

export { nameOf, unwrap, propName, loc, bindings, isReactModule, reference, alternatives };
