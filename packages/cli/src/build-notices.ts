import { readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { bundleComponents, mergeComponents, noticePackageId, writeOutputNotices } from './notices.ts';
import { COMPAT } from './compat.js';

/**
 * The module ids of a bundler run and the source files of the assets it emitted (fonts):
 * { ids, chunks, plugin }. Asset names are relative to the bundler's root (`base`).
 */
export function noticeSources(base: string) {
  const ids = new Set<string>();
  const chunks: string[] = [];
  return {
    ids,
    chunks,
    plugin: {
      name: 'bake-notice-sources',
      generateBundle(_options: any, bundle: Record<string, any>) {
        for (const o of Object.values(bundle)) {
          if (o.type === 'chunk') {
            chunks.push(o.fileName);
            for (const id of o.moduleIds ?? []) ids.add(id);
          } else for (const f of o.originalFileNames ?? []) ids.add(resolve(base, f));
        }
      },
    },
  };
}

/**
 * THIRD_PARTY_NOTICES.txt / .json of a bundle in `outDir`: the npm packages its modules `ids`
 * come from (with the third-party files a package declares), the native dependencies of the app
 * modules and views it uses (`native`: notices components), and bake.config.ts notices.
 * Returns { components, warnings } (a package without a license file is a warning naming the fix).
 */
export function writeBundleNotices(
  opts: Record<string, any>,
  outDir: string,
  what: string,
  where: string,
  ids: Iterable<string>,
  native: any[] = [],
) {
  const found = bundleComponents(ids, { root: opts.root, where });
  const own: any[] = opts.notices ?? [];
  const components = mergeComponents(found.components, native, own);
  const fixed = new Set(own.map(noticePackageId));
  const warnings = found.problems
    .filter((p: string) => !fixed.has(p.slice(0, p.indexOf(':'))))
    .map(
      (p: string) =>
        `third-party notices: ${p}; add a bake.config.ts notices entry with its name, version and license text`,
    );
  let name = basename(opts.root);
  try {
    name = JSON.parse(readFileSync(join(opts.root, 'package.json'), 'utf8')).name ?? name;
  } catch {}
  writeOutputNotices(outDir, {
    title: `${name} ${what}`,
    generator: `bake build (@bake-native/core ${COMPAT['@bake-native/core']})`,
    components,
  });
  return { components, warnings };
}
