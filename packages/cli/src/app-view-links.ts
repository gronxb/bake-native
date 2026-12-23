// Who registers the views a bundle requires (`requires.views`): the app's own views (`bake view new`)
// are registered by the host app, all others by the native code BakeNative generates for them.
import { appModuleSources, appViewModules, appViewSignatures } from '@bake-native/codegen';

/** Splits the views a bundle requires by whether they are the app's own. */
export function splitRequiredViews(required: Record<string, string> | undefined, own: ReadonlySet<string>) {
  const names = Object.keys(required ?? {}).sort();
  return { own: names.filter((n) => own.has(n)), generated: names.filter((n) => !own.has(n)) };
}

type BundleManifest = { file: string; manifest: any };

/** Throws when a bundle was built with another spec of `name` than the current one. */
export function assertViewSignature(manifests: readonly BundleManifest[], name: string, signature: string) {
  for (const { file, manifest } of manifests) {
    const required = manifest.requires?.views?.[name];
    if (required !== undefined && required !== signature)
      throw new Error(
        `${file} requires ${name} signature ${required}, but its current spec provides ${signature}. Rebuild the bundle with the current spec or restore the matching implementation and spec.`,
      );
  }
}

/**
 * The app views a host registers for `manifests`: all views of `root`, and of the other apps whose
 * bundles it shows (`dirs`) the ones those bundles require.
 */
export function linkedAppViews(
  root: string,
  dirs: readonly string[],
  manifests: readonly BundleManifest[],
  target: string,
) {
  const required = new Set(manifests.flatMap(({ manifest }) => Object.keys(manifest.requires?.views ?? {})));
  const seen = new Map<string, { dir: string; signature: string }>();
  const sources: ReturnType<typeof appModuleSources> = [];
  for (const dir of new Set([root, ...dirs])) {
    const views = appViewModules(dir).filter((v) => dir === root || required.has(v.module));
    // Only a required view needs a readable spec here: `bake view gen` reports the others.
    const signatures = appViewSignatures(views.filter((v) => required.has(v.module)));
    const added = views.filter((view) => {
      const signature = signatures[view.module];
      const other = seen.get(view.module);
      if (other && signature !== undefined && other.signature !== signature)
        throw new Error(
          `view ${view.module}: two apps declare different specs (${other.dir}, ${dir}). Rename one of them, or give both the same spec.`,
        );
      if (other) return false;
      if (signature !== undefined) {
        assertViewSignature(manifests, view.module, signature);
        seen.set(view.module, { dir, signature });
      }
      return true;
    });
    sources.push(...appModuleSources(added, dir, target));
  }
  return { sources, names: new Set(seen.keys()) };
}
