// Follows a name in a program to the values its source gives it. Shared by every renderer's style check.
import { patternNames } from './scope.ts';

const nameOf = (node: any) => node?.name ?? node?.value;
/** The name of an object's property, or undefined when only the program knows it. */
export const propName = (node: any) => (node.computed && node.key.type !== 'Literal' ? undefined : nameOf(node.key));

// Imports and constants resolve where the expression is declared. A prop, destructured
// parameter or local mutable binding shadows an outer constant even before its first use.
// The bundler writes a file's own constants as `var`: in `bundled` code, a `var` that gets one value is a constant too.
export function bindings(program: any, { bundled = false } = {}) {
  const frames = new WeakMap();
  const frame = (parent: any) => ({ parent, names: new Map(), resolved: null });
  const root = frame(null);
  const writes: { local: any; target: any; value?: any }[] = [];
  function scan(node: any, local: any, fn: any) {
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
      const isVar = node.kind === 'var';
      const defined = isVar ? fn : local;
      for (const d of node.declarations) {
        for (const name of patternNames(d.id)) {
          if (!isVar)
            defined.names.set(name, node.kind === 'const' && d.id.type === 'Identifier' ? { value: d.init } : null);
          else defined.names.set(name, !bundled || defined.names.has(name) ? null : { assigned: [] });
        }
        if (isVar && d.init) writes.push({ local: defined, target: d.id, value: d.init });
      }
    }
    if (node.type === 'AssignmentExpression')
      writes.push({ local, target: node.left, value: node.operator === '=' ? node.right : undefined });
    if (node.type === 'UpdateExpression') writes.push({ local, target: node.argument });
    if (node.type === 'ForInStatement' || node.type === 'ForOfStatement')
      writes.push({ local, target: node.left.declarations?.[0].id ?? node.left });
    for (const child of Object.values<any>(node)) {
      if (Array.isArray(child)) for (const n of child) scan(n, local, fn);
      else if (child?.type) scan(child, local, fn);
    }
  }
  scan(program, root, root);
  for (const { local, target, value } of writes)
    for (const name of patternNames(target)) {
      let owner = local;
      while (owner && !owner.names.has(name)) owner = owner.parent;
      owner?.names.get(name)?.assigned?.push(target.type === 'Identifier' ? value : undefined);
    }
  function resolveFrame(f: any): any {
    if (f.resolved) return f.resolved;
    const parent = f.parent && resolveFrame(f.parent);
    const values = new Map(parent?.values),
      imports = new Map(parent?.imports),
      params = new Set(parent?.params);
    for (const [name, decl] of f.names) {
      const value = decl?.assigned?.length === 1 ? decl.assigned[0] : decl?.value;
      if (value) values.set(name, value);
      else values.delete(name);
      if (decl?.imported) imports.set(name, decl.imported);
      else imports.delete(name);
      if (decl?.param) params.add(name);
      else params.delete(name);
    }
    f.resolved = {
      values,
      imports,
      params,
      has: (name: string) => f.names.has(name) || !!parent?.has(name),
      at: (node: any) => resolveFrame(frames.get(node) ?? f),
    };
    return f.resolved;
  }
  return resolveFrame(root);
}

/** What a renderer's own calls mean: `expand` gives the values of a call, `object` what a call stands for. */
export interface CallRules {
  expand?: (call: any, choices: (child: any) => any[], includeAbsent: boolean) => any[] | undefined;
  object?: (call: any) => any;
  /** A member that is a value of its own, not a field to look up. */
  opaque?: (member: any) => boolean;
}

export interface AlternativesOptions {
  calls?: CallRules;
  expandArrays?: boolean;
  /** A falsy `&&` counts as null. */
  includeAbsent?: boolean;
}

/**
 * The values `node` can have, as far as the source shows: constants, members of constant objects,
 * both sides of a choice, and the items of an array. A value it cannot follow is returned as it is.
 */
export function alternatives(node: any, scope: any, options: AlternativesOptions = {}, seen = new Set<any>()): any[] {
  if (!node || seen.has(node)) return [null];
  const { calls, expandArrays = true, includeAbsent = false } = options;
  const { values } = scope.at(node);
  const next = new Set(seen).add(node);
  const choices = (child: any): any[] => alternatives(child, scope, options, next);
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
  if (node.type === 'CallExpression') return calls?.expand?.(node, choices, includeAbsent) ?? [node];
  if (node.type === 'MemberExpression') {
    if (calls?.opaque?.(node)) return [node];
    const key = node.computed ? node.property.value : node.property.name;
    if (key === undefined) return [node];
    return choices(node.object).flatMap((found) => {
      const object = found?.type === 'CallExpression' ? (calls?.object?.(found) ?? found) : found;
      const field = object?.properties?.find((p: any) => p.type === 'Property' && propName(p) === key);
      return field ? choices(field.value) : [node];
    });
  }
  return [node];
}

/**
 * The style objects and texts that the style value `node` reaches by name: `styles.a`, `{ ...base }`,
 * an item of an array. What stands in the value itself is not repeated.
 */
export function referencedStyles(node: any, resolve: (expr: any) => any[]): any[] {
  const out: any[] = [];
  const seen = new Set<any>();
  const visit = (n: any, byName: boolean): void => {
    if (!n || seen.has(n)) return;
    seen.add(n);
    switch (n.type) {
      case 'ObjectExpression':
        if (byName) out.push(n);
        for (const p of n.properties) if (p.type === 'SpreadElement') visit(p.argument, false);
        return;
      case 'Literal':
      case 'TemplateLiteral':
        if (byName) out.push(n);
        return;
      case 'ArrayExpression':
        for (const item of n.elements) visit(item?.type === 'SpreadElement' ? item.argument : item, byName);
        return;
      case 'ConditionalExpression':
        visit(n.consequent, byName);
        visit(n.alternate, byName);
        return;
      case 'LogicalExpression':
        if (n.operator !== '&&') visit(n.left, byName);
        visit(n.right, byName);
        return;
      case 'TSAsExpression':
      case 'TSSatisfiesExpression':
      case 'TSNonNullExpression':
      case 'ParenthesizedExpression':
        visit(n.expression, byName);
        return;
      case 'ArrowFunctionExpression':
        if (n.body.type !== 'BlockStatement') visit(n.body, byName);
        return;
      case 'Identifier':
      case 'MemberExpression':
      case 'CallExpression':
        for (const value of resolve(n)) if (value !== n) visit(value, true);
    }
  };
  visit(node, false);
  return out;
}
