// Which module versions the docs site serves. Merging to main deploys the site, but a module can need
// a BakeNative version that is not on npm yet, so such a version waits (registry/published.json).

type Version = { description: string; bake?: string; dependencies?: string[] };
export type RegistryIndex<V extends Version = Version> = {
  modules: Record<string, { latest: string; description: string; versions: Record<string, V> }>;
};

/**
 * The part of `index` that the published BakeNative can use; `fits` says whether it is in a `bake`
 * range. A module without a usable version is left out.
 */
export function servedIndex<I extends RegistryIndex>(index: I, fits: (range: string | undefined) => boolean): I {
  const modules: RegistryIndex['modules'] = {};
  for (const [name, module] of Object.entries(index.modules)) {
    // The index lists a module's versions oldest first.
    const versions = Object.entries(module.versions).filter(([, version]) => fits(version.bake));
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
