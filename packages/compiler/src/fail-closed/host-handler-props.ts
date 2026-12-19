import { staticPropName } from './scope.ts';

// Renderers supply the attributes in evaluation order, one list per host invocation.
// A missing name denotes a spread. Dynamic spreads cannot prove an earlier handler dead.
export type HostProp = { name?: string; value: any; node?: any };
export type HostProps = { attrs: HostProp[]; expand?: (node: any) => any[] };
type Events = Map<string, { definite: boolean; values: Set<any> }>;

function combine(branches: Events[]): Events {
  const result: Events = new Map();
  for (const branch of branches) {
    for (const [name, event] of branch) {
      if (!result.has(name))
        result.set(name, { definite: branches.every((b) => b.get(name)?.definite), values: new Set() });
      const entry = result.get(name)!;
      for (const value of event.values) entry.values.add(value);
    }
  }
  return result;
}

export function hostHandlers({ attrs, expand }: HostProps, resolve: (node: any) => any): any[] {
  const cache = new Map<any, Events>();
  function spread(expr: any): Events {
    const obj = resolve(expr);
    if (!obj) return new Map();
    if (cache.has(obj)) return cache.get(obj)!;
    cache.set(obj, new Map()); // An initializer may (indirectly) refer to itself.
    let events: Events = new Map();
    if (obj.type === 'ObjectExpression') {
      events = collect(
        obj.properties.map((p: any) =>
          p.type === 'SpreadElement'
            ? { value: p.argument }
            : { name: staticPropName(p.key, p.computed), value: p.value, node: p },
        ),
      );
    } else if (obj.type === 'ConditionalExpression') {
      events = combine([spread(obj.consequent), spread(obj.alternate)]);
    } else if (obj.type === 'LogicalExpression') {
      events = combine([obj.operator === '&&' ? new Map() : spread(obj.left), spread(obj.right)]);
    } else if (expand && (obj.type === 'CallExpression' || obj.type === 'MemberExpression')) {
      events = combine(expand(obj).map(spread));
    }
    cache.set(obj, events);
    return events;
  }

  function collect(props: HostProp[]): Events {
    const events: Events = new Map();
    for (const { name, value, node } of props) {
      if (name != null) {
        if (/^on[A-Z]/.test(name)) events.set(name, { definite: true, values: new Set([value]) });
        continue;
      }
      if (node?.type === 'Property') continue; // Unknown computed key, not a spread.
      for (const [key, next] of spread(value)) {
        const previous = events.get(key);
        events.set(
          key,
          next.definite || !previous
            ? next
            : {
                definite: previous.definite,
                values: new Set([...previous.values, ...next.values]),
              },
        );
      }
    }
    return events;
  }

  const handlers: any[] = [];
  for (const event of collect(attrs).values())
    for (const value of event.values) handlers.push(...(expand ? expand(value) : [value]));
  return handlers;
}
