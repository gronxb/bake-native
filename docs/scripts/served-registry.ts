// Which module versions the docs site serves. Merging to main deploys the site, but a module version can need
// a BakeNative that is not on npm yet, and its `bake` range cannot prove that it does not. So the site offers the
// version that registry/published.json names. How a line is raised: docs/design/bake-add/registry.md.

type Version = { description: string; bake?: string; dependencies?: string[] };
export type RegistryIndex<V extends Version = Version> = {
  modules: Record<string, { latest: string; description: string; versions: Record<string, V> }>;
};

/**
 * `bake`: the newest BakeNative on npm. `modules`: for each module, the version that `bake add` takes, or null for
 * one that waits for a BakeNative release.
 */
export type Published = { bake: string; modules: Record<string, string | null> };

const FILE = 'registry/published.json';

/** The text of registry/published.json (null: no file). The build never asks npm, and stops when it cannot tell. */
export function readPublished(text: string | null): Published {
  const help = '{ "bake": "<the newest BakeNative on npm>", "modules": { "<name>": "<version>" or null } }';
  if (text === null) throw new Error(`${FILE} is missing: add it with ${help}`);
  let value: { bake?: unknown; modules?: unknown } | null;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`${FILE}: ${(error as Error).message}`);
  }
  const bake = value?.bake;
  if (typeof bake !== 'string' || !/^\d+\.\d+\.\d+$/.test(bake)) {
    throw new Error(`${FILE}: "bake" must be a version like 1.0.0, not ${JSON.stringify(bake)}: write ${help}`);
  }
  const modules = value?.modules;
  if (typeof modules !== 'object' || modules === null || Array.isArray(modules)) {
    throw new Error(`${FILE}: "modules" must name a version for each module: write ${help}`);
  }
  return { bake, modules: modules as Published['modules'] };
}

/**
 * The index that the site serves: `latest` of each module is its line in `published`, and null leaves it out. Every
 * version whose `bake` range `fits` stays listed, also a newer one: an app may have it, and `bake module` reads it again.
 */
export function servedIndex<I extends RegistryIndex>(
  index: I,
  published: Published,
  fits: (range: string) => boolean,
): I {
  for (const name of Object.keys(published.modules)) {
    if (!Object.hasOwn(index.modules, name))
      throw new Error(`${FILE} names ${name}, which is no module: remove its line`);
  }
  const modules: RegistryIndex['modules'] = {};
  for (const [name, module] of Object.entries(index.modules)) {
    const versions = Object.entries(module.versions).filter(([version, { bake }]) => {
      // module.json without "bake" becomes "*".
      if (!bake || bake === '*') {
        throw new Error(`${name}@${version} does not say which BakeNative it needs: set "bake" in its module.json`);
      }
      return fits(bake);
    });
    if (!Object.hasOwn(published.modules, name)) {
      throw new Error(
        `${FILE} has no line for ${name}: add "${name}": "<version>" to "modules", with a version that an app on BakeNative ${published.bake} was compiled with, or null when it waits for a release`,
      );
    }
    const latest = published.modules[name];
    if (latest === null) {
      // An app may have such a version, and leaving the module out would remove its address.
      const usable = versions.map(([version]) => version);
      if (usable.length) {
        throw new Error(
          `${FILE} says that ${name} waits for a release, but ${usable.join(', ')} can be used on BakeNative ${published.bake}: name one that compiles there (when none does, a new version), or raise "bake" in the module.json of a version that is not merged yet`,
        );
      }
      continue;
    }
    if (typeof latest !== 'string') {
      throw new Error(`${FILE} names ${JSON.stringify(latest)} for ${name}: write a version like "1.0.0", or null`);
    }
    if (!Object.hasOwn(module.versions, latest)) {
      throw new Error(
        `${FILE} names ${name}@${latest}, which does not exist: name one of ${Object.keys(module.versions).join(', ')}`,
      );
    }
    const { bake, description } = module.versions[latest]!;
    if (!fits(bake!)) {
      throw new Error(`${FILE} names ${name}@${latest}, which needs BakeNative ${bake}: ${published.bake} is on npm`);
    }
    modules[name] = { ...module, latest, description, versions: Object.fromEntries(versions) };
  }
  for (const [name, { latest, versions }] of Object.entries(modules)) {
    for (const dependency of versions[latest]!.dependencies ?? []) {
      if (!modules[dependency]) {
        throw new Error(
          `${FILE} offers ${name}@${latest}, but not ${dependency}, which it depends on: name a version of ${dependency}, or an older one of ${name}`,
        );
      }
    }
  }
  return { ...index, modules };
}

/** One line for each module whose newest version is not the one the site offers. */
export function waitingModules(index: RegistryIndex, published: Published): string[] {
  return Object.entries(index.modules)
    .filter(([name, { latest }]) => latest !== published.modules[name])
    .map(([name, { latest }]) => `${name}@${latest} waits: the site offers ${published.modules[name] ?? 'no version'}`);
}
