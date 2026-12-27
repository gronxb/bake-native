// Reads which members of native modules a source file calls without the app naming them.
import { parseSync } from '@bake-native/compiler';

export interface NativeCaller {
  module: string;
  /** Sorted. A module that is only looked up has none here. */
  members: string[];
}

const text = (n: any): string | undefined => (typeof n?.value === 'string' ? n.value : undefined);

/** Every node with its ancestors, the nearest one last. */
function nodes(root: any): { n: any; up: any[] }[] {
  const out: { n: any; up: any[] }[] = [];
  const walk = (n: any, up: any[]) => {
    if (Array.isArray(n)) for (const child of n) walk(child, up);
    else if (typeof n?.type === 'string') {
      out.push({ n, up });
      for (const [key, child] of Object.entries(n)) if (key !== 'loc' && key !== 'range') walk(child, [...up, n]);
    }
  };
  walk(root, []);
  return out;
}

/**
 * The calls of `invokeModule('<module>', '<member>')`, of core's `invoke` and of `NativeModuleRegistry`. A member in a
 * variable is read when that is a parameter of a named function: then the calls of the function give the names. The
 * reader throws for every other call, so that none is missed.
 */
export function nativeCallers(file: string, source: string): NativeCaller[] {
  const all = nodes((parseSync(file, source) as any).program);
  const found = new Map<string, Set<string>>();
  const unread = (n: any, what: string): never => {
    throw new Error(`${file}:${source.slice(0, n.start).split('\n').length}: cannot read ${what} of a native call`);
  };
  const namesOf = (n: any, up: any[]): string[] => {
    if (text(n) !== undefined) return [text(n)!];
    if (n?.type !== 'Identifier') return unread(n ?? up.at(-1), 'the member');
    // The nearest function with this parameter, and the constant that holds it.
    const at = up.findLastIndex((f) => f.params?.some((p: any) => p.type === 'Identifier' && p.name === n.name));
    const fn = up[at];
    const name = fn?.id?.name ?? (up[at - 1]?.type === 'VariableDeclarator' ? up[at - 1].id.name : undefined);
    if (!name) return unread(n, 'the member');
    const place = fn.params.findIndex((p: any) => p.name === n.name);
    const uses = all.filter(({ n: use, up: above }) => {
      const parent = above.at(-1);
      return use.type === 'Identifier' && use.name === name && parent !== fn && parent.id !== use;
    });
    return uses.flatMap(({ n: use, up: above }) => {
      const call = above.at(-1);
      if (call.type !== 'CallExpression' || call.callee !== use) return unread(use, 'the member');
      return [text(call.arguments[place]) ?? unread(call, 'the member')];
    });
  };
  const add = (module: any, members: string[]) => {
    const name = text(module) ?? unread(module, 'the module');
    if (!found.has(name)) found.set(name, new Set());
    for (const member of members) found.get(name)!.add(member);
  };
  const imported = all.some(
    ({ n }) => n.type === 'ImportSpecifier' && n.imported.name === 'invoke' && n.local.name === 'invoke',
  );
  for (const { n, up } of all) {
    const parent = up.at(-1);
    if ((n.type === 'Identifier' && n.name === 'invokeModule') || text(n) === 'invokeModule') {
      const above = up.at(-2);
      if (above?.type === 'UnaryExpression' && above.operator === 'typeof') continue;
      if (parent.type !== 'MemberExpression' || above?.type !== 'CallExpression' || above.callee !== parent)
        unread(n, 'a use');
      add(above.arguments[0], namesOf(above.arguments[1], up));
    } else if (imported && n.type === 'CallExpression' && n.callee.name === 'invoke') {
      // `invoke` of core. A module of the app may compute its member: `requires.nativeModules` speaks about it.
      add(n.arguments[0], text(n.arguments[1]) === undefined ? [] : [text(n.arguments[1])!]);
    } else if (n.type === 'Identifier' && n.name === 'NativeModuleRegistry') {
      if (/^(Import|Export)Specifier$/.test(parent.type)) continue;
      const above = up.at(-2);
      if (parent.type !== 'MemberExpression' || above?.type !== 'CallExpression' || above.callee !== parent)
        unread(n, 'a use');
      add(above.arguments[0], []);
    }
  }
  return [...found]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([module, members]) => ({ module, members: [...members].sort() }));
}
