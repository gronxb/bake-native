import { staticPropName } from './scope.ts';

// Renderers supply the attributes in evaluation order, one list per host invocation.
// A missing name denotes a spread. Dynamic spreads cannot prove an earlier binding dead.
export type HostProp = { name?: string; value: any; node?: any };
export type HostProps = { primitive?: string; attrs: HostProp[]; expand?: (node: any) => any[] };
type Bindings = Map<string, { definite: boolean; values: Set<any> }>;

function combine(branches: Bindings[]): Bindings {
  const result: Bindings = new Map();
  for (const branch of branches) {
    for (const [name, binding] of branch) {
      if (!result.has(name))
        result.set(name, { definite: branches.every((b) => b.get(name)?.definite), values: new Set() });
      const entry = result.get(name)!;
      for (const value of binding.values) entry.values.add(value);
    }
  }
  return result;
}

export function hostBindings({ attrs, expand }: HostProps, resolve: (node: any) => any): Bindings {
  const cache = new Map<any, Bindings>();
  function spread(expr: any): Bindings {
    const obj = resolve(expr);
    if (!obj) return new Map();
    if (cache.has(obj)) return cache.get(obj)!;
    cache.set(obj, new Map()); // An initializer may (indirectly) refer to itself.
    let bindings: Bindings = new Map();
    if (obj.type === 'ObjectExpression') {
      bindings = collect(
        obj.properties.map((p: any) =>
          p.type === 'SpreadElement'
            ? { value: p.argument }
            : { name: staticPropName(p.key, p.computed), value: p.value, node: p },
        ),
      );
    } else if (obj.type === 'ConditionalExpression') {
      bindings = combine([spread(obj.consequent), spread(obj.alternate)]);
    } else if (obj.type === 'LogicalExpression') {
      bindings = combine([obj.operator === '&&' ? new Map() : spread(obj.left), spread(obj.right)]);
    } else if (expand && (obj.type === 'CallExpression' || obj.type === 'MemberExpression')) {
      bindings = combine(expand(obj).map(spread));
    }
    cache.set(obj, bindings);
    return bindings;
  }

  function collect(props: HostProp[]): Bindings {
    const bindings: Bindings = new Map();
    for (const { name, value, node } of props) {
      if (name != null) {
        if (name === 'ref' || /^on[A-Z]/.test(name)) bindings.set(name, { definite: true, values: new Set([value]) });
        continue;
      }
      if (node?.type === 'Property') continue; // Unknown computed key, not a spread.
      for (const [key, next] of spread(value)) {
        const previous = bindings.get(key);
        bindings.set(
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
    return bindings;
  }

  return collect(attrs);
}
