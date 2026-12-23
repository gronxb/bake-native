// Follows a name in a program to the values its source gives it. Shared by every renderer's style check.
import { patternNames } from './scope.ts';

const nameOf = (node: any) => node?.name ?? node?.value;
/** The name of an object's property, or undefined when only the program knows it. */
export const propName = (node: any) => (node.computed && node.key.type !== 'Literal' ? undefined : nameOf(node.key));

const FUNCTIONS = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration']);
const BLOCKS = new Set([
  'BlockStatement',
  'CatchClause',
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'SwitchStatement',
]);

// Imports and constants resolve where the expression is declared. A prop, destructured
// parameter or local mutable binding shadows an outer constant even before its first use.
// The bundler writes a file's own constants as `var`: in `bundled` code, a `var` that gets one value is a constant too.
export function bindings(program: any, { bundled = false } = {}) {
  const frames = new Map<any, any>();
  const frame = (parent: any) => ({ parent, names: new Map(), resolved: null });
  const root = frame(null);
  const writes: { local: any; target: any; value?: any }[] = [];
  function scan(node: any, local: any, fn: any) {
    if (!node?.type) return;
    const functionNode = FUNCTIONS.has(node.type);
    if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') {
      if (node.id) local.names.set(node.id.name, { value: node });
    }
    if (functionNode) {
      local = fn = frame(local);
      if (node.id) local.names.set(node.id.name, { value: node });
      for (const param of node.params) for (const name of patternNames(param)) local.names.set(name, { param: true });
    } else if (BLOCKS.has(node.type)) {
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
    for (const key in node) {
      const child = node[key];
      if (typeof child !== 'object' || child === null) continue;
      if (Array.isArray(child)) for (const n of child) scan(n, local, fn);
      else if (child.type) scan(child, local, fn);
    }
  }
  scan(program, root, root);
  for (const { local, target, value } of writes)
    for (const name of patternNames(target)) {
      let owner = local;
      while (owner && !owner.names.has(name)) owner = owner.parent;
      owner?.names.get(name)?.assigned?.push(target.type === 'Identifier' ? value : undefined);
    }
  // Looked up through the enclosing scopes on demand: a bundle has thousands of names and of scopes.
  function resolveFrame(f: any): any {
    if (f.resolved) return f.resolved;
    const find = (name: string) => {
      let owner = f;
      while (owner && !owner.names.has(name)) owner = owner.parent;
      return owner?.names.get(name);
    };
    const lookup = (read: (decl: any) => any) => ({
      get: (name: string) => read(find(name)) || undefined,
      has: (name: string) => !!read(find(name)),
    });
    f.resolved = {
      values: lookup((decl) => (decl?.assigned?.length === 1 ? decl.assigned[0] : decl?.value)),
      imports: lookup((decl) => decl?.imported),
      params: lookup((decl) => decl?.param),
      has: (name: string) => find(name) !== undefined,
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
 * Each value is returned once, however many ways lead to it.
 */
export function alternatives(node: any, scope: any, options: AlternativesOptions = {}, seen = new Set<any>()): any[] {
  const { calls, expandArrays = true, includeAbsent = false } = options;
  const path = new Set(seen);
  const known = new Map<any, any[]>();
  // Whether a value refers to itself: what is found inside such a loop depends on where it was entered.
  let looped = false;
  const choices = (n: any): any[] => {
    if (!n) return [null];
    if (path.has(n)) {
      looped = true;
      return [null];
    }
    const before = known.get(n);
    if (before) return before;
    const outer = looped;
    looped = false;
    path.add(n);
    const found = [...new Set(step(n))];
    path.delete(n);
    if (!looped) known.set(n, found);
    looped ||= outer;
    return found;
  };
  const step = (n: any): any[] => {
    if (['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ParenthesizedExpression'].includes(n.type))
      return choices(n.expression);
    if (n.type === 'Identifier') {
      const value = scope.at(n).values.get(n.name);
      return value ? choices(value) : [n];
    }
    if (n.type === 'ConditionalExpression') return [...choices(n.consequent), ...choices(n.alternate)];
    if (n.type === 'LogicalExpression') {
      // A falsy spread preserves earlier handlers, even when reached through a field or hook.
      if (n.operator === '&&') return includeAbsent ? [null, ...choices(n.right)] : choices(n.right);
      return [...choices(n.left), ...choices(n.right)];
    }
    if (expandArrays && n.type === 'ArrayExpression') return n.elements.flatMap(choices);
    if (n.type === 'CallExpression') return calls?.expand?.(n, choices, includeAbsent) ?? [n];
    if (n.type === 'MemberExpression') {
      if (calls?.opaque?.(n)) return [n];
      const key = n.computed ? n.property.value : n.property.name;
      if (key === undefined) return [n];
      return choices(n.object).flatMap((found) => {
        const object = found?.type === 'CallExpression' ? (calls?.object?.(found) ?? found) : found;
        const field = object?.properties?.find((p: any) => p.type === 'Property' && propName(p) === key);
        return field ? choices(field.value) : [n];
      });
    }
    return [n];
  };
  return choices(node);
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
