import type { FindingCollector, FindingLedger } from '../types.ts';

/**
 * Tracks plugin findings per module id during `bake dev`: a dev server transforms a module
 * again on each save, so clearing a module's findings on `load` drops stale errors when files
 * are fixed or deleted. `of(ids)` returns current findings for the active module graph.
 */
export function createFindingLedger<T>(collectors: readonly FindingCollector<T>[]): FindingLedger<T> {
  const found = new Map<string, T[]>();
  const clean = (id: string) => id.split('?')[0];

  const settle = (key: string) => {
    for (const collector of collectors) {
      if (!collector.errors.length) continue;
      const list = found.get(key) ?? [];
      list.push(...collector.errors.splice(0));
      found.set(key, list);
    }
  };

  /** Runs `hook`; any findings pushed into `collectors` belong to `key`. */
  const during = (key: string, hook: () => any) => {
    let result;
    try {
      result = hook();
    } catch (err) {
      settle(key);
      throw err;
    }
    if (typeof result?.then !== 'function') {
      settle(key);
      return result;
    }
    return result.finally(() => settle(key));
  };

  return {
    of(ids: Iterable<string>): T[] {
      const out: T[] = [];
      for (const id of ids) out.push(...(found.get(clean(id)) ?? []));
      return out;
    },
    files: () => [...found].filter(([, list]) => list.length).map(([key]) => key),
    reset: {
      name: 'bake-finding-ledger',
      enforce: 'pre',
      load(id: string) {
        found.delete(clean(id));
        return null;
      },
    },
    wrap<P extends Record<string, any> | null | undefined | false>(plugin: P): P {
      if (!plugin) return plugin;
      const out: Record<string, any> = { ...plugin };
      for (const name of ['resolveId', 'load', 'transform'] as const) {
        const hook = plugin[name];
        if (typeof hook === 'function') {
          out[name] = function (this: any, ...args: any[]) {
            const key = clean(name === 'resolveId' ? (args[1] ?? args[0]) : name === 'load' ? args[0] : args[1]);
            return during(key, () => hook.apply(this, args));
          };
        } else if (hook && typeof hook === 'object' && typeof hook.handler === 'function') {
          const fn = hook.handler;
          out[name] = {
            ...hook,
            handler(this: any, ...args: any[]) {
              const key = clean(name === 'resolveId' ? (args[1] ?? args[0]) : name === 'load' ? args[0] : args[1]);
              return during(key, () => fn.apply(this, args));
            },
          };
        }
      }
      return out as P;
    },
  };
}
