// Which module versions the docs site serves. Merging to main deploys the site, but a module can need
// a BakeNative version that is not on npm yet, so such a version waits (registry/published.json).

type Version = { description: string; bake?: string; dependencies?: string[] };
export type RegistryIndex<V extends Version = Version> = {
  modules: Record<string, { latest: string; description: string; versions: Record<string, V> }>;
};

/**
 * The newest BakeNative on npm, from the text of registry/published.json (null: no file). The build
 * never asks npm, and stops when it cannot tell.
 */
export function publishedVersion(text: string | null): string {
  const where = 'registry/published.json';
  const help = '{ "bake": "<the newest BakeNative on npm>" }';
  if (text === null) throw new Error(`${where} is missing: add it with ${help}`);
  let bake: unknown;
  try {
    bake = (JSON.parse(text) as { bake?: unknown } | null)?.bake;
  } catch (error) {
    throw new Error(`${where}: ${(error as Error).message}`);
  }
  if (typeof bake !== 'string' || !/^\d+\.\d+\.\d+$/.test(bake)) {
    throw new Error(`${where}: "bake" must be a version like 1.0.0, not ${JSON.stringify(bake)}: write ${help}`);
  }
  return bake;
}

/**
 * The part of `index` that the published BakeNative can use; `fits` says whether it is in a `bake`
 * range. A module without a usable version is left out. A version that names no minimum is an error.
 */
export function servedIndex<I extends RegistryIndex>(index: I, fits: (range: string) => boolean): I {
  const modules: RegistryIndex['modules'] = {};
  for (const [name, module] of Object.entries(index.modules)) {
    // The index lists a module's versions oldest first.
    const versions = Object.entries(module.versions).filter(([version, { bake }]) => {
      // module.json without "bake" becomes "*".
      if (!bake || bake === '*') {
        throw new Error(`${name}@${version} does not say which BakeNative it needs: set "bake" in its module.json`);
      }
      return fits(bake);
    });
    const newest = versions.at(-1);
    if (!newest) continue;
    modules[name] = {
      ...module,
      latest: newest[0],
      description: newest[1].description,
      versions: Object.fromEntries(versions),
    };
  }
  for (const [name, { latest, versions }] of Object.entries(modules)) {
    for (const dependency of versions[latest]!.dependencies ?? []) {
      if (!modules[dependency]) {
        throw new Error(
          `${name}@${latest} is served, but no version of ${dependency}, which it depends on, works with the published BakeNative: raise "bake" in ${name}'s module.json too`,
        );
      }
    }
  }
  return { ...index, modules };
}
