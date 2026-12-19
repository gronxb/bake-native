// Follow only values introduced by the renderer's host bindings. An arbitrary object with
// a target property or an event-like parameter name is not evidence of an element handle.
import { FUNCTION_TYPES } from './ast-utils.ts';
import { buildConstBindings, isGlobalThisNode, resolveConstChain, unwrap } from './binding-utils.ts';
import { walkLive } from './dead-branches.ts';
import { hostHandlers, type HostProps } from './host-handler-props.ts';
import { staticPropName } from './scope.ts';

type Origin = 'ref' | 'event' | 'element' | 'ownerDocument' | undefined;

function member(origin: Origin, name: string | undefined): Origin {
  if (origin === 'event' && (name === 'target' || name === 'currentTarget')) return 'element';
  if (origin === 'ref' && name === 'current') return 'element';
  if (origin === 'element' && name === 'ownerDocument') return 'ownerDocument';
  if (origin === 'ownerDocument' && name === 'activeElement') return 'element';
  return undefined;
}

export function elementOrigin(
  program: any,
  dead: Set<any>,
  scopes: WeakMap<any, Set<string> | undefined>,
  refs: any[],
  props: HostProps[],
): (node: any) => Origin {
  const bindings = buildConstBindings(program, dead, scopes);
  const origins = new Map<Set<string>, Map<string, () => Origin>>();
  const patterns = new WeakMap<object, () => Origin>();
  const cache = new WeakMap<object, Origin>();

  function origin(node: any): Origin {
    const cur = unwrap(node);
    if (!cur) return;
    if (cache.has(cur)) return cache.get(cur);
    cache.set(cur, undefined); // Stop cyclic aliases before following their initializers.
    let result: Origin;
    if (cur.type === 'Identifier') {
      const scope = scopes.get(cur);
      if (scope) {
        const read = origins.get(scope)?.get(cur.name);
        result = read ? read() : origin(bindings.get(scope)?.get(cur.name));
      }
    } else if (cur.type === 'ObjectPattern') {
      result = patterns.get(cur)?.();
    } else if (cur.type === 'MemberExpression') {
      result = member(origin(cur.object), staticPropName(cur.property, cur.computed));
    } else if (cur.type === 'CallExpression') {
      const c = unwrap(cur.callee);
      if (
        (c?.type === 'MemberExpression' &&
          !c.computed &&
          c.property?.name === '__bakeActiveElement' &&
          isGlobalThisNode(c.object, scopes, bindings)) ||
        (c?.type === 'Identifier' && c.name === '__bakeActiveElement' && !scopes.get(c))
      )
        result = 'element';
    }
    cache.set(cur, result);
    return result;
  }

  // Defer reads until every binding is indexed, including function declarations after a use.
  function bind(pattern: any, read: () => Origin, stable = true): void {
    if (pattern?.type === 'Identifier') {
      if (!stable) return;
      const scope = scopes.get(pattern);
      if (!scope) return;
      if (!origins.has(scope)) origins.set(scope, new Map());
      origins.get(scope)!.set(pattern.name, read);
    } else if (pattern?.type === 'ObjectPattern') {
      patterns.set(pattern, read);
      for (const p of pattern.properties) {
        if (p.type !== 'Property') continue;
        const name = staticPropName(p.key, p.computed);
        bind(p.value, () => member(read(), name), stable);
      }
    } else if (pattern?.type === 'AssignmentPattern') bind(pattern.left, read, stable);
  }

  for (const id of refs) bind(id, () => 'ref');
  walkLive(
    program,
    (node, parent) => {
      if (node.type === 'FunctionDeclaration' && node.id) {
        const scope = scopes.get(node.id);
        if (!scope) return;
        if (!bindings.has(scope)) bindings.set(scope, new Map());
        bindings.get(scope)!.set(node.id.name, node);
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'ObjectPattern') {
        bind(node.id, () => origin(node.init), parent?.kind === 'const');
      }
    },
    dead,
  );
  const seen = new Set<any>();
  function checkHandler(expr: any): void {
    const fn = resolveConstChain(expr, scopes, bindings);
    if (!fn || seen.has(fn)) return;
    seen.add(fn);
    if (FUNCTION_TYPES.has(fn.type)) bind(fn.params[0], () => 'event');
    else if (fn.type === 'ConditionalExpression') {
      checkHandler(fn.consequent);
      checkHandler(fn.alternate);
    } else if (fn.type === 'LogicalExpression') {
      if (fn.operator !== '&&') checkHandler(fn.left);
      checkHandler(fn.right);
    }
  }
  for (const group of props)
    for (const handler of hostHandlers(group, (node) => resolveConstChain(node, scopes, bindings)))
      checkHandler(handler);
  return origin;
}
