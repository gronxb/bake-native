// The third-party notices of the built website (docs/dist/public): the packages in its own scripts and styles, its
// fonts, and the logos of other projects. `docs` runs it after `waku build`:
//
//   node tools/release/site-notices.ts
//
// docs/scripts/bundled-modules.ts lists the source files of the bundles. Code a tool adds to them has no file there
// (TOOLS), nor have the logos (LOGOS). It fails on a package without a license text, on a logo that is not the
// file named here or has no entry, and on a compiled or bundled file of the built site without notices.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bundleComponents,
  licenseFiles,
  mergeComponents,
  NOTICES,
  sortComponents,
  writeOutputNotices,
  type NoticeComponent,
} from '../../packages/cli/src/notices.ts';
import { componentProblems, LICENSES, read, repo } from './licenses.ts';
import { files, publicProblems } from './studio-notices.ts';

const docs = join(repo, 'docs');
const SITE = join(docs, 'dist/public');
/** Beside the bundles, not at the root: compiled files in another folder need notices of their own. */
const ASSETS_DIR = join(SITE, 'assets');
const MODULES = join(docs, 'dist/bundled-modules.json');

/** Packages that write code of their own into the output, and where it is. `from`: the package it comes with. */
const TOOLS = [
  { name: 'tailwindcss', where: 'assets/*.css' },
  { name: 'vite', where: 'assets/*.js (the preload helper)' },
  { name: 'rolldown', from: 'vite', where: 'assets/*.js (the module runtime)' },
];

/** Packages published without their license file: the text of their repository at the tag of the version. */
const TEXTS: Record<string, { title: string; file: string }> = {
  '@vitejs/plugin-rsc': {
    title: 'LICENSE of https://github.com/vitejs/vite-plugin-react, the repository of this package',
    file: join(repo, 'packages/cli/licenses/vite-plugin-react.txt'),
  },
};

/** Logos of other projects in docs/public, each the exact file of the named commit. */
export const LOGOS = [
  {
    name: 'React logo',
    file: 'frameworks/react.svg',
    sha256: 'ebdfad4916a4c4b5ec0bdf80fe9c8476a7cb8b7e925e502f78260098cd65a543',
    url: 'https://github.com/reactjs/react.dev/blob/3d9862bce9612a3aefb110d6e1f623e907e8bce2/public/images/brand/logo_light.svg',
    license: 'CC-BY-4.0',
    note: 'The React logo, unchanged, from the react.dev repository, whose README says that content submitted to react.dev is\nCC-BY-4.0 licensed. It is used to refer to React. The license does not cover trademark rights.',
    text: () => read(join(LICENSES, 'CC-BY-4.0.txt')),
  },
  {
    name: 'Octane logo',
    file: 'frameworks/octane.svg',
    sha256: '1caf64cdacad8db55707afd4aa8662ed0b5840318ca77af68e2b5b5a839fa865',
    url: 'https://github.com/octanejs/octane/blob/19d4871f06bae845b689342eaf2eba755bc3c8ef/website/public/favicon.svg',
    license: 'MIT',
    note: 'The Octane logo, unchanged, from the octane repository. It is used to refer to Octane.',
    text: () => licenseFiles(packageDir('octane', join(repo, 'packages/octane')))[0]?.text ?? '',
  },
];

/** The folder of an installed package, as `from` resolves it. */
function packageDir(name: string, from: string): string {
  const require = createRequire(join(realpathSync(from), 'package.json'));
  for (const base of require.resolve.paths(name) ?? [])
    if (existsSync(join(base, name, 'package.json'))) return realpathSync(join(base, name));
  throw new Error(`${name} is not installed in ${from}`);
}

function toolComponent({ name, from, where }: { name: string; from?: string; where: string }): NoticeComponent {
  const dir = packageDir(name, from ? packageDir(from, docs) : docs);
  const pkg = JSON.parse(read(join(dir, 'package.json')));
  return {
    name,
    version: pkg.version,
    license: pkg.license,
    url: `https://www.npmjs.com/package/${name}/v/${pkg.version}`,
    where: [where],
    texts: licenseFiles(dir),
  };
}

/** BakeNative's own SVG files, at the root of docs/public. */
const OWN_SVG = /^(bakenative-(logo|mark)(-dark)?|favicon)\.svg$/;

/**
 * The logos in `publicDir`, and what is wrong with them: one is not the file its entry names, or a file in `frameworks`
 * or an SVG file anywhere has no entry. Other pictures elsewhere are not looked at.
 */
export function logoComponents(publicDir: string): { components: NoticeComponent[]; problems: string[] } {
  const problems: string[] = [];
  const components = LOGOS.map((logo) => {
    const file = join(publicDir, logo.file);
    const got = existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : 'missing';
    if (got !== logo.sha256) problems.push(`${logo.file} is not the ${logo.name} of ${logo.url} (SHA-256 ${got})`);
    return {
      name: logo.name,
      version: null,
      license: logo.license,
      url: logo.url,
      where: [logo.file],
      texts: [
        { title: 'Note', text: logo.note },
        { title: logo.license, text: logo.text() },
      ],
    };
  });
  for (const path of files(publicDir)) {
    const file = relative(publicDir, path).split(sep).join('/');
    if (!/^frameworks\/|\.svg$/i.test(file) || OWN_SVG.test(file) || LOGOS.some((logo) => logo.file === file)) continue;
    problems.push(`${file} has no entry in LOGOS: add its source and license there, or remove the file`);
  }
  return { components, problems };
}

export function siteInventory(ids: string[], publicDir: string): { components: NoticeComponent[]; problems: string[] } {
  const bundle = bundleComponents(ids, { root: docs, where: 'assets' });
  for (const c of bundle.components) {
    const text = TEXTS[c.name];
    if (text && !c.texts.length) c.texts = [{ title: text.title, text: read(text.file) }];
  }
  const logos = logoComponents(publicDir);
  const components = sortComponents(mergeComponents(bundle.components, TOOLS.map(toolComponent), logos.components));
  return { components, problems: [...logos.problems, ...componentProblems(components)] };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!existsSync(MODULES)) throw new Error(`${MODULES} is missing: run waku build first`);
  const { components, problems } = siteInventory(JSON.parse(read(MODULES)), SITE);
  writeOutputNotices(ASSETS_DIR, {
    title: 'bake-native.com: the scripts, styles, fonts and logos of this website',
    generator: 'tools/release/site-notices.ts (https://github.com/gronxb/bake-native)',
    components,
  });
  problems.push(...publicProblems(SITE));
  for (const p of problems) console.error(`✗ the built site: ${p}`);
  if (problems.length) process.exit(1);
  console.log(`✓ docs/dist/public/assets/${NOTICES}: ${components.length} components`);
}
