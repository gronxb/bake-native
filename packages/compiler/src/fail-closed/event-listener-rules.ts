// Closed-by-default `addEventListener` / `removeEventListener` event type checking on tracked
// `CloseWatcher`, `WebSocket`, `FileReader`, `Worker`, and `AbortSignal` instances.
import { issue } from '@bake-native/core/host';
import { lit } from './ast-utils.ts';
import { unwrap } from './binding-utils.ts';
import { walkLive } from './dead-branches.ts';
import { staticPropName, type FreeReference } from './scope.ts';
import { SUPPORT } from './support.ts';

export function apiEventListenerIssues(
  program: any,
  dead: Set<any>,
  refs: FreeReference[],
  scopes: WeakMap<any, Set<string> | undefined>,
): any[] {
  const eventsByApi: Record<string, string[]> = SUPPORT.globals.eventsByApi ?? {};
  const ctorNames = ['CloseWatcher', 'WebSocket', 'FileReader', 'Worker', 'AbortController', 'AbortSignal'] as const;
  const freeSets = new Map<string, Set<any>>();
  let anyCtor = false;
  for (const name of ctorNames) {
    const s = new Set(refs.filter((r) => r.name === name).map((r) => r.node));
    if (s.size) anyCtor = true;
    freeSets.set(name, s);
  }
  if (!anyCtor) return [];

  const isFree = (c: any, name: string): boolean => {
    const u = unwrap(c);
    const set = freeSets.get(name)!;
    return (
      (u?.type === 'Identifier' && set.has(u)) || (u?.type === 'MemberExpression' && !u.computed && set.has(u.property))
    );
  };

  const apiByBinding = new Map<Set<string>, Map<string, string>>();
  const record = (id: any, api: string) => {
    if (id?.type !== 'Identifier') return;
    const s = scopes.get(id);
    if (!s) return;
    if (!apiByBinding.has(s)) apiByBinding.set(s, new Map());
    apiByBinding.get(s)!.set(id.name, api);
  };

  const apiOf = (expr: any): string | null => {
    const u = unwrap(expr);
    if (!u) return null;
    if (u.type === 'NewExpression') {
      for (const name of ['CloseWatcher', 'WebSocket', 'FileReader', 'Worker', 'AbortController']) {
        if (isFree(u.callee, name)) return name;
      }
    }
    if (u.type === 'CallExpression' && u.callee?.type === 'MemberExpression') {
      const prop = staticPropName(u.callee.property, u.callee.computed);
      if (isFree(u.callee.object, 'AbortSignal') && (prop === 'abort' || prop === 'timeout' || prop === 'any')) {
        return 'AbortSignal';
      }
    }
    if (u.type === 'MemberExpression' && staticPropName(u.property, u.computed) === 'signal') {
      if (apiOf(u.object) === 'AbortController') return 'AbortSignal';
    }
    if (u.type === 'Identifier') {
      const s = scopes.get(u);
      return (s ? apiByBinding.get(s)?.get(u.name) : undefined) ?? null;
    }
    return null;
  };

  const out: any[] = [];
  walkLive(
    program,
    (node) => {
      if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.init) {
        const api = apiOf(node.init);
        if (api) record(node.id, api);
      }
      if (node.type !== 'CallExpression') return;
      const c = unwrap(node.callee);
      if (c?.type !== 'MemberExpression') return;
      const method = staticPropName(c.property, c.computed);
      if (method !== 'addEventListener' && method !== 'removeEventListener') return;
      const api = apiOf(c.object);
      if (!api || !eventsByApi[api]) return;
      const type = lit(node.arguments?.[0]);
      if (typeof type !== 'string') return;
      const allowed = eventsByApi[api];
      if (allowed.includes(type)) return;
      out.push({
        ...issue(
          'api-event-unsupported',
          `${api}:${type}`,
          `${api}.${method}('${type}')`,
          null,
          `native ${api} dispatches only ${allowed.map((e) => `'${e}'`).join(', ')}`,
          `listen for one of ${allowed.map((e) => `'${e}'`).join(', ')}, or branch on import.meta.env.BAKE_TARGET`,
        ),
        start: node.arguments[0].start,
      });
    },
    dead,
  );
  return out;
}
