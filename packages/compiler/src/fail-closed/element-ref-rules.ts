// Closed-by-default checks on native element handles (host refs, event targets and `document.activeElement`):
// member allow-list, ref `addEventListener` events, and Canvas view `getContext()` types.
import { issue } from '@bake-native/core/host';
import { lit } from './ast-utils.ts';
import {
  buildConstBindings,
  resolveConstChain,
  isFeatureTestPosition,
  OBJECT_PROTO_MEMBERS,
  unwrap,
} from './binding-utils.ts';
import { elementOrigin } from './element-origin.ts';
import { markDeadBranches, walkLive } from './dead-branches.ts';
import { freeReferences, staticPropName } from './scope.ts';
import { SUPPORT } from './support.ts';

/** What an app uses in place of `member` on the ref of a View, Text or Pressable. */
function viewRefReplacement(member: string): string {
  if (/^scroll/.test(member))
    return 'read the offset in onScroll (event.currentTarget.scrollTop), and set it with scrollTo on a <ScrollView> ref';
  if (/^getBoundingClientRect$|^getClientRects$/.test(member))
    return 'call measureInWindow((x, y, width, height) => …) on the ref, or read the size in onLayout';
  // measureInWindow includes transforms, and these sizes do not.
  if (/^(offset|client)(Left|Top|Width|Height)$/.test(member))
    return 'read the box in onLayout, or call measureInWindow((x, y, width, height) => …) on the ref for the painted box in the window';
  return 'use a ViewRef method or branch on import.meta.env.BAKE_TARGET';
}

/** Calls `found` for each member that an assignment target writes, also inside a destructuring pattern. */
function writtenMembers(target: any, found: (member: any) => void): void {
  const node = unwrap(target);
  if (node?.type === 'MemberExpression') found(node);
  else if (node?.type === 'ArrayPattern') for (const item of node.elements) writtenMembers(item, found);
  else if (node?.type === 'ObjectPattern')
    for (const p of node.properties) writtenMembers(p.type === 'Property' ? p.value : p, found);
  else if (node?.type === 'RestElement') writtenMembers(node.argument, found);
  else if (node?.type === 'AssignmentPattern') writtenMembers(node.left, found);
}

export function elementRefIssues(
  program: any,
  dead: Set<any>,
  hostRefs: any[],
  scopes?: WeakMap<any, Set<string> | undefined>,
  guardedPaths?: WeakMap<any, Set<string>>,
  hostHandlers: any[] = [],
  target?: string,
): any[] {
  const allowedMembers = new Set<string>(SUPPORT.element.members ?? []);
  const allowedEvents = new Set<string>(SUPPORT.element.events ?? []);
  const unsentEvent = (type: string) =>
    Object.values<any>(SUPPORT.events.supported).find((entry) => entry.why && entry.event === type);
  const unsupportedMembers: Record<string, { why: string; instead: string }> = SUPPORT.element.unsupportedMembers ?? {};

  const resolvedScopes = scopes ?? new WeakMap<any, Set<string> | undefined>();
  const resolvedGuards = guardedPaths ?? new WeakMap<any, Set<string>>();
  if (!scopes) freeReferences(program, undefined, resolvedScopes, resolvedGuards);

  const bindings = buildConstBindings(program, dead, resolvedScopes);
  if (target && hostHandlers.some((group) => group.primitive)) {
    dead = new Set(dead);
    markDeadBranches(program, dead, (node) => {
      const expr = unwrap(node);
      const value = expr?.type === 'Identifier' ? resolveConstChain(expr, resolvedScopes, bindings) : expr;
      const env = value?.object;
      if (
        value?.type === 'MemberExpression' &&
        staticPropName(value.property, value.computed) === 'BAKE_TARGET' &&
        env?.type === 'MemberExpression' &&
        staticPropName(env.property, env.computed) === 'env' &&
        env.object?.type === 'MetaProperty' &&
        env.object.meta.name === 'import'
      )
        return { type: 'Literal', value: target };
      return value;
    });
  }
  const origin = elementOrigin(program, dead, resolvedScopes, hostRefs, hostHandlers, bindings);
  const out: any[] = [];

  const pageElementUnsupported: Record<string, { why: string; instead: string }> =
    SUPPORT.globals?.memberUnsupported ?? {};

  function checkMember(receiver: any, prop: string | undefined, start: number): void {
    if (!prop || OBJECT_PROTO_MEMBERS.has(prop) || prop === 'then' || prop.startsWith('__')) return;
    const kind = origin(receiver);
    if (kind === 'view') {
      const members: string[] = SUPPORT.element.viewRef.members;
      if (!members.includes(prop))
        out.push({
          ...issue(
            'element-ref-member',
            prop,
            'ViewRef member `.' + prop + '`',
            null,
            'a ViewRef exposes only ' + members.join(', '),
            viewRefReplacement(prop),
          ),
          start,
        });
      return;
    }
    if (kind !== 'element' && kind !== 'ownerDocument') return;
    const owner = kind === 'ownerDocument';
    if (owner ? prop === 'activeElement' : allowedMembers.has(prop)) return;
    const pageMeta =
      owner && (prop === 'documentElement' || prop === 'body')
        ? (pageElementUnsupported[`document.${prop}`] ?? null)
        : null;
    out.push({
      ...issue(
        'element-ref-member',
        prop,
        `${owner ? 'element.ownerDocument' : 'element handle'} member \`.${prop}\``,
        owner ? pageMeta : (unsupportedMembers[prop] ?? null),
        owner
          ? 'native element.ownerDocument exposes only activeElement'
          : 'native element handles expose only the documented element members (see the support list)',
        'use JSX props and component state, a supported element API, or branch on import.meta.env.BAKE_TARGET',
      ),
      start,
    });
  }

  // Reading an offset is fine. Hosts move the content only through scrollTo.
  function checkScrollWrite(node: any): void {
    const prop = staticPropName(node.property, node.computed);
    if ((prop !== 'scrollTop' && prop !== 'scrollLeft') || origin(node.object) !== 'element') return;
    out.push({
      ...issue(
        'element-scroll-write',
        prop,
        `writing \`.${prop}\` of an element`,
        null,
        'scroll offsets are read-only on native targets, so nothing scrolls',
        `call scrollTo({ ${prop === 'scrollTop' ? 'top' : 'left'}: … }) on the element, or scrollTo on a <ScrollView> ref`,
      ),
      start: node.property.start,
    });
  }

  function checkDynamicOwnerDocument(receiver: any, start: number): void {
    if (origin(receiver) !== 'ownerDocument') return;
    out.push({
      ...issue(
        'element-ref-member',
        'ownerDocument[dynamic]',
        'dynamic property access on `element.ownerDocument`',
        null,
        'native element.ownerDocument exposes only activeElement (there are no global documentElement/body elements because several roots can share one app)',
        "put the class or CSS variable on the app's top <View>/<view>, and use the Appearance API for light and dark mode (or branch on import.meta.env.BAKE_TARGET === 'web')",
      ),
      start,
    });
  }

  walkLive(
    program,
    (node, parent) => {
      if (node.type === 'CallExpression') {
        const c = unwrap(node.callee);
        if (c?.type === 'MemberExpression' && origin(c.object) === 'element') {
          const method = staticPropName(c.property, c.computed);
          if (method === 'addEventListener' || method === 'removeEventListener') {
            const type = lit(node.arguments?.[0]);
            if (typeof type === 'string' && !allowedEvents.has(type.toLowerCase())) {
              out.push({
                ...issue(
                  'element-ref-event',
                  `element:${type}`,
                  `element.${method}('${type}')`,
                  unsentEvent(type.toLowerCase()) ?? null,
                  `native element handles deliver only ${[...allowedEvents].join(', ')} (another event can throw E_UNSUPPORTED or never arrive)`,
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
                  "the native Canvas view supports only experimental 'webgpu' contexts (other context types return null)",
                  "use `getContext('webgpu')`, SVG elements, or `measureText` from `@bake-native/core` for text measurement",
                ),
                start: node.arguments[0].start,
              });
            }
          }
        }
      }

      if (node.type === 'AssignmentExpression' || node.type === 'ForOfStatement' || node.type === 'ForInStatement')
        writtenMembers(node.left, checkScrollWrite);
      else if (node.type === 'UpdateExpression') writtenMembers(node.argument, checkScrollWrite);

      if (node.type === 'MemberExpression') {
        const prop = staticPropName(node.property, node.computed);
        if (prop === 'documentElement' || prop === 'body') {
          checkMember(node.object, prop, node.property.start);
        } else if (node.computed && !prop) {
          checkDynamicOwnerDocument(node.object, node.property.start);
        } else if (!isFeatureTestPosition(node, parent)) {
          checkMember(node.object, prop, node.property.start);
        }
      }

      if (node.type === 'ObjectPattern') {
        for (const p of node.properties) {
          if (p.type !== 'Property') continue;
          const prop = staticPropName(p.key, p.computed);
          if (prop === 'documentElement' || prop === 'body') {
            checkMember(node, prop, p.key.start);
          } else if (p.computed && !prop) {
            checkDynamicOwnerDocument(node, p.key.start);
          } else if (p.value?.type !== 'AssignmentPattern') {
            checkMember(node, prop, p.key.start);
          }
        }
      }
    },
    dead,
  );
  return out;
}
