// Closed-by-default checks on native element handles (host refs, event targets and `document.activeElement`):
// member allow-list, ref `addEventListener` events, and Canvas view `getContext()` types.
import { issue } from '@bake-native/core/host';
import { lit } from './ast-utils.ts';
import { isFeatureTestPosition, OBJECT_PROTO_MEMBERS, unwrap } from './binding-utils.ts';
import { elementOrigin } from './element-origin.ts';
import { walkLive } from './dead-branches.ts';
import { freeReferences, staticPropName } from './scope.ts';
import { SUPPORT } from './support.ts';

// Primitive bindings are checked in source, before the bundler folds target guards.
function webBranch(test: any): boolean | undefined {
  const expr = unwrap(test);
  if (expr?.type !== 'BinaryExpression' || !/^[!=]==?$/.test(expr.operator)) return;
  const target = expr.right?.value === 'web' ? expr.left : expr.left?.value === 'web' ? expr.right : undefined;
  const env = target?.object;
  if (
    target?.type === 'MemberExpression' &&
    staticPropName(target.property, target.computed) === 'BAKE_TARGET' &&
    env?.type === 'MemberExpression' &&
    staticPropName(env.property, env.computed) === 'env' &&
    env.object?.type === 'MetaProperty' &&
    env.object.meta.name === 'import'
  )
    return expr.operator.startsWith('=');
}

export function elementRefIssues(
  program: any,
  dead: Set<any>,
  hostRefs: any[],
  scopes?: WeakMap<any, Set<string> | undefined>,
  guardedPaths?: WeakMap<any, Set<string>>,
  hostHandlers: any[] = [],
): any[] {
  const allowedMembers = new Set<string>(SUPPORT.element.members ?? []);
  const allowedEvents = new Set<string>(SUPPORT.element.events ?? []);
  const unsupportedMembers: Record<string, { why: string; instead: string }> = SUPPORT.element.unsupportedMembers ?? {};

  const resolvedScopes = scopes ?? new WeakMap<any, Set<string> | undefined>();
  const resolvedGuards = guardedPaths ?? new WeakMap<any, Set<string>>();
  if (!scopes) freeReferences(program, undefined, resolvedScopes, resolvedGuards);

  if (hostHandlers.some((group) => group.primitive)) {
    dead = new Set(dead);
    walkLive(
      program,
      (node) => {
        if (node.type === 'IfStatement' || node.type === 'ConditionalExpression' || node.type === 'JSXIfExpression') {
          const web = webBranch(node.test);
          if (web !== undefined) dead.add(web ? node.consequent : node.alternate);
        } else if (node.type === 'LogicalExpression') {
          const web = webBranch(node.left);
          if ((web === true && node.operator === '&&') || (web === false && node.operator === '||'))
            dead.add(node.right);
        }
      },
      dead,
    );
  }
  const origin = elementOrigin(program, dead, resolvedScopes, hostRefs, hostHandlers);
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
            'use a ViewRef method or branch on import.meta.env.BAKE_TARGET',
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
                  "the native Canvas view supports only experimental 'webgpu' contexts (other context types return null)",
                  "use `getContext('webgpu')`, SVG elements, or `measureText` from `@bake-native/core` for text measurement",
                ),
                start: node.arguments[0].start,
              });
            }
          }
        }
      }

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
