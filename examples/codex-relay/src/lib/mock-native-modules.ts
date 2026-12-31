/** For `vi.mock`: a `NativeModuleRegistry` that has only `modules`, so that a missing one fails as in an app. */
export function mockRegistry(modules: Record<string, object>) {
  const get = (name: string) => modules[name] ?? null;
  return {
    get,
    getEnforcing(name: string) {
      const found = get(name);
      if (!found) throw new Error(`the test has no native module ${name}`);
      return found;
    },
  };
}
