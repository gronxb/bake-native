// Which `invoke(module, method)` calls with names known only at run time stand behind
// `hasNative(module + '.' + method)`. A check counts for a call only when both read the same two
// variables and neither variable can hold another value in between.
import { VISITOR_KEYS } from '@bake-native/compiler';

/** The scope that declares an identifier, as `freeReferences` records it. */
export type ScopeOf = (identifier: any) => object | undefined;

export interface GuardedNames {
  /** The names a `hasNative(...)` argument checks, as a key; undefined when it proves nothing. */
  checked(argument: any): string | undefined;
  /** The names an `invoke(module, method, ...)` call reads, as the same key. */
  called(args: any[] | undefined): string | undefined;
}

/** The identifiers a pattern binds or writes. */
function patternIds(p: any, out: any[] = []): any[] {
  if (p?.type === 'Identifier') out.push(p);
  else if (p?.type === 'AssignmentPattern') patternIds(p.left, out);
  else if (p?.type === 'RestElement') patternIds(p.argument, out);
  else if (p?.type === 'ArrayPattern') for (const q of p.elements) patternIds(q, out);
  else if (p?.type === 'ObjectPattern')
    for (const q of p.properties) patternIds(q.type === 'RestElement' ? q : q.value, out);
  return out;
}

/** `a + '.' + b` or `${a}.${b}` as its variables and text, in order. */
function parts(n: any): any[] {
  if (n?.type === 'BinaryExpression' && n.operator === '+') return [...parts(n.left), ...parts(n.right)];
  if (n?.type === 'TemplateLiteral')
    return n.quasis.flatMap((q: any, i: number) => [
      ...(q.value.cooked === '' ? [] : [q.value.cooked]),
      ...(i < n.expressions.length ? [n.expressions[i]] : []),
    ]);
  return [typeof n?.value === 'string' ? n.value : n];
}

/** Variables that keep one value: parameters and initialized `const`/`let`, never written again. */
function stableNames(program: any, scopeOf: ScopeOf): (id: any) => boolean {
  const declared = new Map<object, Set<string>>();
  const written = new Map<object, Set<string>>();
  const add = (to: Map<object, Set<string>>, pattern: any) => {
    for (const id of patternIds(pattern)) {
      const scope = scopeOf(id);
      if (!scope) continue;
      let names = to.get(scope);
      if (!names) to.set(scope, (names = new Set()));
      names.add(id.name);
    }
  };
  const visit = (n: any): void => {
    if (typeof n?.type !== 'string') return;
    if (n.params) for (const p of n.params) add(declared, p);
    if (n.type === 'VariableDeclaration')
      for (const d of n.declarations) {
        if (n.kind === 'var') add(written, d.id);
        else if (d.init) add(declared, d.id);
      }
    else if (n.type === 'AssignmentExpression') add(written, n.left);
    else if (n.type === 'UpdateExpression') add(written, n.argument);
    else if (n.type === 'ForInStatement' || n.type === 'ForOfStatement') {
      if (n.left.type !== 'VariableDeclaration') add(written, n.left);
      else if (n.left.kind !== 'var') for (const d of n.left.declarations) add(declared, d.id);
    }
    for (const key of VISITOR_KEYS[n.type] ?? Object.keys(n)) {
      const v = n[key];
      if (Array.isArray(v)) for (const c of v) visit(c);
      else if (v && typeof v === 'object') visit(v);
    }
  };
  visit(program);
  return (id) => {
    const scope = scopeOf(id);
    return Boolean(scope && declared.get(scope)?.has(id.name) && !written.get(scope)?.has(id.name));
  };
}

export function guardedNames(program: any, scopeOf: ScopeOf): GuardedNames {
  // Most bundles hold no such check: read the program only when one appears.
  let stable: ((id: any) => boolean) | undefined;
  const scopeIds = new Map<object, number>();
  const nameKey = (id: any): string => {
    const scope = scopeOf(id)!;
    if (!scopeIds.has(scope)) scopeIds.set(scope, scopeIds.size);
    return `${scopeIds.get(scope)}:${id.name}`;
  };
  const key = (module: any, method: any): string | undefined => {
    if (module?.type !== 'Identifier' || method?.type !== 'Identifier') return;
    stable ??= stableNames(program, scopeOf);
    return stable(module) && stable(method) ? `${nameKey(module)}.${nameKey(method)}` : undefined;
  };
  return {
    checked(argument) {
      const [module, dot, method, ...rest] = parts(argument);
      return dot === '.' && !rest.length ? key(module, method) : undefined;
    },
    called: (args) => key(args?.[0], args?.[1]),
  };
}
