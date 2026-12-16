// Closed-by-default checks on native element handles (tracked host refs and `document.activeElement`):
// member allow-list, ref `addEventListener` events, and `<canvas>` `getContext()` types.
import { issue } from '@bake-native/core/host';
import { lit } from './ast-utils.ts';
import {
  buildConstBindings,
  isFeatureTestPosition,
  isGlobalThisNode,
  OBJECT_PROTO_MEMBERS,
  resolveConstChain,
  unwrap,
} from './binding-utils.ts';
import { walkLive } from './dead-branches.ts';
import { freeReferences, staticPropName } from './scope.ts';
import { SUPPORT } from './support.ts';

export function elementRefIssues(
  program: any,
  dead: Set<any>,
  hostRefs: any[],
  scopes?: WeakMap<any, Set<string> | undefined>,
  guardedPaths?: WeakMap<any, Set<string>>,
): any[] {
  const allowedMembers = new Set<string>(SUPPORT.element.members ?? []);
  const allowedEvents = new Set<string>(SUPPORT.element.events ?? []);
  const unsupportedMembers: Record<string, { why: string; instead: string }> = SUPPORT.element.unsupportedMembers ?? {};

  const resolvedScopes = scopes ?? new WeakMap<any, Set<string> | undefined>();
  const resolvedGuards = guardedPaths ?? new WeakMap<any, Set<string>>();
  if (!scopes) freeReferences(program, undefined, resolvedScopes, resolvedGuards);

  const bindings = buildConstBindings(program, dead, resolvedScopes);
  const refsByScope = new Map<Set<string>, Set<string>>();
  for (const id of hostRefs) {
    if (id?.type !== 'Identifier') continue;
    const s = resolvedScopes.get(id);
    if (!s) continue;
    if (!refsByScope.has(s)) refsByScope.set(s, new Set());
    refsByScope.get(s)!.add(id.name);
  }

  const isActiveElementCall = (n: any): boolean => {
    const u = unwrap(n);
    if (u?.type !== 'CallExpression') return false;
    const c = unwrap(u.callee);
    return (
      (c?.type === 'MemberExpression' &&
        !c.computed &&
        c.property?.name === '__bakeActiveElement' &&
        isGlobalThisNode(c.object, resolvedScopes, bindings)) ||
      (c?.type === 'Identifier' && c.name === '__bakeActiveElement' && !resolvedScopes.get(c))
    );
  };

  const isElementHandle = (receiver: any): boolean => {
    const cur = resolveConstChain(receiver, resolvedScopes, bindings);
    if (!cur) return false;
    if (isActiveElementCall(cur)) return true;
    if (cur.type === 'MemberExpression' && staticPropName(cur.property, cur.computed) === 'current') {
      if (cur.object?.type === 'Identifier') {
        const s = resolvedScopes.get(cur.object);
        return Boolean(s && refsByScope.get(s)?.has(cur.object.name));
      }
    }
    return false;
  };

  const out: any[] = [];
  walkLive(
    program,
    (node, parent) => {
      if (node.type === 'CallExpression') {
        const c = unwrap(node.callee);
        if (c?.type === 'MemberExpression' && isElementHandle(c.object)) {
          const method = staticPropName(c.property, c.computed);
          if (method === 'addEventListener' || method === 'removeEventListener') {
            const type = lit(node.arguments?.[0]);
            if (typeof type === 'string' && !allowedEvents.has(type.toLowerCase())) {
              out.push({
                ...issue(
                  'element-ref-event',
                  `element:${type}`,
                  `element.${method}('${type}')`,
                  null,
                  `native element handles deliver only ${[...allowedEvents].join(', ')} (other events throw E_UNSUPPORTED)`,
                  'use a JSX event handler or one of the supported ref events',
                ),
                start: node.arguments[0].start,
              });
            }
          } else if (method === 'getContext') {
            const ctxType = lit(node.arguments?.[0]);
            if (typeof ctxType === 'string' && ctxType !== 'webgpu') {
              out.push({
                ...issue(
                  'canvas-context',
                  ctxType,
                  `canvas.getContext('${ctxType}')`,
                  null,
                  "native <canvas> supports only experimental 'webgpu' contexts (other context types return null)",
                  "use `getContext('webgpu')`, SVG elements, or `measureText` from `@bake-native/core` for text measurement",
                ),
                start: node.arguments[0].start,
              });
            }
          }
        }
      }

      if (node.type === 'MemberExpression' && isElementHandle(node.object)) {
        const prop = staticPropName(node.property, node.computed);
        if (!prop || allowedMembers.has(prop) || OBJECT_PROTO_MEMBERS.has(prop)) return;
        if (prop === 'then' || prop.startsWith('__') || isFeatureTestPosition(node, parent)) return;
        const hint = unsupportedMembers[prop];
        out.push({
          ...issue(
            'element-ref-member',
            prop,
            `element handle member \`.${prop}\``,
            hint ?? null,
            'native element handles expose only the documented layout, focus, popover/dialog, media, and ViewRef members (see the support list)',
            'use JSX props and component state, a supported element API, or branch on import.meta.env.BAKE_TARGET',
          ),
          start: node.property.start,
        });
      }

      if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' && node.init) {
        if (!isElementHandle(node.init)) return;
        for (const p of node.id.properties) {
          if (p.type !== 'Property' || p.value?.type === 'AssignmentPattern') continue;
          const prop = staticPropName(p.key, p.computed);
          if (
            !prop ||
            allowedMembers.has(prop) ||
            OBJECT_PROTO_MEMBERS.has(prop) ||
            prop === 'then' ||
            prop.startsWith('__')
          )
            continue;
          const hint = unsupportedMembers[prop];
          out.push({
            ...issue(
              'element-ref-member',
              prop,
              `element handle member \`.${prop}\``,
              hint ?? null,
              'native element handles expose only the documented layout, focus, popover/dialog, media, and ViewRef members (see the support list)',
              'use JSX props and component state, a supported element API, or branch on import.meta.env.BAKE_TARGET',
            ),
            start: p.key.start,
          });
        }
      }
    },
    dead,
  );
  return out;
}
