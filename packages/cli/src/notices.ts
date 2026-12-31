// Third-party notices: the data and the text shared by the npm packages' notices
// (tools/release/third-party.ts, at release) and the notices `bake build` writes into an app's
// outputs (guides/packaging.mdx, "Third-party notices").
//
// A notices document is a list of components: { name, version, license, url, where, texts }, where
// `where` names the files of the output that contain the component and `texts` are its license
// texts ({ title, text }), taken from the component's own files. It is written twice next to
// what it describes: THIRD_PARTY_NOTICES.txt (people) and THIRD_PARTY_NOTICES.json (an about
// screen, and the next output that contains this one).
//
// What an app output contains comes from the build itself:
// - JavaScript: the npm packages of the modules the bundler put into the bundle (each module's
//   nearest package.json with a name; the app's own package is not listed), and the third-party
//   files a package declares in ASSETS when the bundle contains one of them (icon geometry, the
//   Geist fonts a bundle carries).
// - The runtime: the notices the runtime was built with (the Apple runtime carries them in each
//   framework, tools/build-xcframework), or, in a BakeNative checkout, the same inventory made
//   from its sources (tools/release/third-party.ts runtimeInventory).
// - The app's own entries: bake.config.ts `notices`.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// This file, or the dist/ chunk tsdown bundled it into: the package root holds licenses/.
const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = existsSync(join(here, 'licenses')) ? here : dirname(here);
export const NOTICES = 'THIRD_PARTY_NOTICES.txt' as const;
export const NOTICES_JSON = 'THIRD_PARTY_NOTICES.json' as const;
/** The JSON form's version. */
export const NOTICES_FORMAT = 1 as const;

/** One component of a notices document. */
export interface NoticeComponent {
  name: string;
  version: string | null;
  license: string | null;
  url: string;
  /** Where its source is, as a sentence (a license such as MPL-2.0 asks for it). */
  source?: string;
  /** The files of the output that contain it. */
  where: string[];
  texts: { title: string; text: string }[];
}

const read = (file: string) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const LICENSE_FILE = /^(licen[cs]e|copying|copyright|notice|unlicense)([-_.].*)?$/i;

/** A package's or crate's own license files: [{ title, text }]. */
export function licenseFiles(dir: string, extra: string[] = []): { title: string; text: string }[] {
  const names = readdirSync(dir).filter((f) => LICENSE_FILE.test(f) && statSync(join(dir, f)).isFile());
  for (const f of extra) if (f && !names.includes(f) && existsSync(join(dir, f))) names.push(f);
  return names.sort().map((f) => ({ title: f, text: read(join(dir, f)) }));
}

/** A license text this package ships (licenses/<id>.txt), for a component that has none of its own. */
export const canonicalLicense = (id: string) => ({
  title: `${id} (bake-native licenses/${id}.txt)`,
  text: read(join(packageRoot, 'licenses', `${id}.txt`)),
});

/**
 * Third-party files in the npm packages' own sources (no build bundles them), by package.
 * `files`: package-relative paths. `texts`: { file } (package-relative), { zip, entry } (a file
 * inside a zip in the package, read by the release tool), { canonical } (licenses/<id>.txt) or
 * { title, text }. tools/release/third-party.ts lists them in the package's notices; `bake build`
 * lists one in an app's when the app's bundle contains one of its files.
 */
export const ASSETS: Record<string, any[]> = {
  '@bake-native/core': [
    {
      name: 'Geist and Geist Mono fonts',
      version: { file: 'fonts/README.md', pattern: 'version (\\d+\\.\\d+\\.\\d+)' },
      license: 'OFL-1.1',
      url: 'https://github.com/vercel/geist-font',
      files: [
        'fonts/Geist-Variable.ttf',
        'fonts/Geist-Italic-Variable.ttf',
        'fonts/GeistMono-Variable.ttf',
        'fonts/GeistMono-Italic-Variable.ttf',
      ],
      texts: [{ file: 'fonts/OFL.txt' }],
    },
    {
      name: 'Material Icons and Material Symbols (24x24 SVG path data)',
      version: null,
      license: 'Apache-2.0',
      url: 'https://github.com/google/material-design-icons',
      files: ['src/tab-icons.js', 'src/header-icons.json'],
      texts: [
        {
          title: 'Notice',
          text: "The icon geometry in tab-icons.js and header-icons.json (24x24 SVG paths) comes from Google's\nMaterial Icons and Material Symbols, licensed under the Apache License, Version 2.0.",
        },
        { canonical: 'Apache-2.0' },
      ],
    },
  ],
  'bake-native': [
    {
      name: 'JSI (of the Hermes JavaScript engine)',
      version: { file: 'vendor/jsi/upstream.json', pattern: '"commit": "([0-9a-f]{40})"' },
      license: 'MIT',
      url: 'https://github.com/facebook/hermes',
      files: ['decorator.h', 'hermes-interfaces.h', 'instrumentation.h', 'jsi-inl.h', 'jsi.cpp', 'jsi.h'].map(
        (name) => `vendor/jsi/jsi/${name}`,
      ),
      texts: [{ file: 'vendor/jsi/LICENSE' }],
    },
  ],
  '@bake-native/react': [
    {
      name: '@vitejs/plugin-react (React Fast Refresh runtime)',
      version: { file: 'src/refresh-runtime.js', pattern: '@vitejs/plugin-react (\\d+\\.\\d+\\.\\d+)' },
      license: 'MIT',
      url: 'https://github.com/vitejs/vite-plugin-react',
      files: ['src/refresh-runtime.js'],
      texts: [{ canonical: 'vite-plugin-react' }],
    },
    {
      name: 'React (react-refresh, in the React Fast Refresh runtime)',
      version: null,
      license: 'MIT',
      url: 'https://github.com/facebook/react',
      files: ['src/refresh-runtime.js'],
      texts: [{ canonical: 'react' }],
    },
    {
      name: 'React Refresh Webpack Plugin (a part of the React Fast Refresh runtime)',
      version: null,
      license: 'MIT',
      url: 'https://github.com/pmmmwh/react-refresh-webpack-plugin',
      files: ['src/refresh-runtime.js'],
      texts: [{ canonical: 'react-refresh-webpack-plugin' }],
    },
  ],
  'create-bake-app': [
    {
      name: 'shadcn/ui (components and theme of the shadcn templates)',
      version: null,
      license: 'MIT',
      url: 'https://github.com/shadcn-ui/ui',
      files: [
        'templates/octane-shadcn/src/components/ui/badge.tsrx',
        'templates/octane-shadcn/src/components/ui/button.tsrx',
        'templates/octane-shadcn/src/components/ui/card.tsrx',
        'templates/octane-shadcn/src/lib/utils.ts',
        'templates/octane-shadcn/src/styles.css',
        'templates/react-shadcn/src/components/ui/badge.tsx',
        'templates/react-shadcn/src/components/ui/button-variants.ts',
        'templates/react-shadcn/src/components/ui/button.native.tsx',
        'templates/react-shadcn/src/components/ui/button.tsx',
        'templates/react-shadcn/src/components/ui/card.tsx',
        'templates/react-shadcn/src/lib/utils.ts',
        'templates/react-shadcn/src/styles.css',
      ],
      texts: [{ canonical: 'shadcn-ui' }],
    },
    {
      name: 'Gradle Wrapper',
      version: {
        file: 'templates/base/android/gradle/wrapper/gradle-wrapper.properties',
        pattern: 'gradle-([\\d.]+)-bin\\.zip',
      },
      license: 'Apache-2.0',
      url: 'https://github.com/gradle/gradle',
      files: ['templates/base/android/gradlew', 'templates/base/android/gradle/wrapper/gradle-wrapper.jar'],
      // The jar's own license file (META-INF/LICENSE).
      texts: [
        {
          zip: 'templates/base/android/gradle/wrapper/gradle-wrapper.jar',
          entry: 'META-INF/LICENSE',
          title: 'gradle-wrapper.jar META-INF/LICENSE',
        },
      ],
    },
  ],
  '@bake-native/debugger-frontend': [
    {
      name: 'Chromium DevTools Frontend',
      version: { file: 'src/manifest.js', pattern: "version:\\s*'([^']+)'" },
      license: 'BSD-3-Clause',
      url: 'https://chromium.googlesource.com/devtools/devtools-frontend',
      files: ['src/manifest.js', 'CHROMIUM_DEVTOOLS_LICENSE.txt'],
      texts: [{ file: 'CHROMIUM_DEVTOOLS_LICENSE.txt', title: 'Chromium DevTools Frontend (BSD-3-Clause)' }],
    },
  ],
};

/**
 * An ASSETS entry as a component of the package in `dir`. `zip(file, entry)` reads a zip entry
 * (only the release tool needs one: no app bundle contains the Gradle wrapper).
 */
export function assetComponent(
  asset: any,
  dir: string,
  { where = asset.files, zip }: { where?: string[]; zip?: (file: string, entry: string) => string | null } = {},
): NoticeComponent {
  const version =
    asset.version && existsSync(join(dir, asset.version.file))
      ? (read(join(dir, asset.version.file)).match(new RegExp(asset.version.pattern))?.[1] ?? null)
      : null;
  const texts = asset.texts.flatMap((t: any) => {
    if (t.canonical) return [canonicalLicense(t.canonical)];
    if (t.text) return [{ title: t.title, text: t.text }];
    if (t.zip) {
      if (!zip)
        throw new Error(`${asset.name}: its license text is inside ${t.zip}, which only the release tool reads`);
      const text = zip(join(dir, t.zip), t.entry);
      return text ? [{ title: t.title, text }] : [];
    }
    return existsSync(join(dir, t.file)) ? [{ title: t.file, text: read(join(dir, t.file)) }] : [];
  });
  return { name: asset.name, version, license: asset.license, url: asset.url, where, texts };
}

// ------------------------------------------------------------------------------------------ the bundle

type PackageOwner = { dir: string; pkg: any } | null;
/** The nearest directory at or above `dir` with a package.json that has a name: { dir, pkg } or null. */
function owningPackage(dir: string, packageCache: Map<string, PackageOwner>): PackageOwner {
  if (packageCache.has(dir)) return packageCache.get(dir) ?? null;
  let found: { dir: string; pkg: any } | null = null;
  const file = join(dir, 'package.json');
  if (existsSync(file)) {
    try {
      const pkg = JSON.parse(readFileSync(file, 'utf8'));
      if (typeof pkg.name === 'string' && pkg.name) found = { dir, pkg };
    } catch {}
  }
  if (!found && dirname(dir) !== dir) found = owningPackage(dirname(dir), packageCache);
  packageCache.set(dir, found);
  return found;
}
const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
};

function noticePackageId({ name, version }: { name: string; version?: string | null }) {
  return JSON.stringify([name, version ?? '']);
}

/**
 * The npm packages, and the ASSETS files of them, that the modules `ids` of a bundle come from.
 * `ids`: absolute module paths as the bundler reports them (virtual \0 ids and queries are
 * ignored) and the source files of the fonts and other assets it copied. The app's own package
 * (`root`) is not listed. `where`: the output file the bundle is (app.hbc, assets/index-x.js).
 * Returns { components, problems }: a package without a license text is a problem (the caller
 * decides whether it fails).
 */
export function bundleComponents(
  ids: Iterable<string>,
  { root, where, notices = [] }: { root: string; where: string; notices?: NoticeComponent[] },
): { components: NoticeComponent[]; problems: string[] } {
  const packageCache = new Map<string, PackageOwner>();
  const supplied = new Map<string, NoticeComponent>();
  for (const notice of notices) {
    const id = noticePackageId(notice);
    if (notice.texts.length && !supplied.has(id)) supplied.set(id, notice);
  }
  const own = real(root);
  const byDir = new Map<string, { dir: string; pkg: any; files: Set<string> }>();
  for (const raw of ids) {
    if (typeof raw !== 'string' || raw.startsWith('\0')) continue;
    const id = raw.split('?')[0];
    if (!isAbsolute(id) || !existsSync(id)) continue;
    const owner = owningPackage(dirname(real(id)), packageCache);
    if (!owner || owner.dir === own) continue;
    const entry = byDir.get(owner.dir) ?? byDir.set(owner.dir, { ...owner, files: new Set() }).get(owner.dir)!;
    entry.files.add(relative(owner.dir, real(id)).split('\\').join('/'));
  }
  const components: NoticeComponent[] = [];
  const problems: string[] = [];
  for (const { dir, pkg, files } of byDir.values()) {
    for (const asset of ASSETS[pkg.name] ?? []) {
      const used = asset.files.filter((f: string) => files.has(f));
      // Where the bundle has it: a font is a file of its own, icon geometry is inside the bundle.
      if (used.length)
        components.push(
          assetComponent(asset, dir, {
            where: used.map((f: string) =>
              /\.(ttf|otf|woff2?)$/i.test(f) ? `${pkg.name}/${f}` : `${where} (${pkg.name}/${f})`,
            ),
          }),
        );
    }
    const texts = licenseFiles(dir);
    const license = typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? null);
    const fallback = texts.length ? undefined : supplied.get(noticePackageId(pkg));
    if (!texts.length && !fallback) {
      const label = pkg.version ? `${pkg.name}@${pkg.version}` : pkg.name;
      problems.push(`${label}: no license file in ${dir} (license ${license ?? 'not declared'})`);
    }
    components.push({
      name: pkg.name,
      version: pkg.version ?? null,
      license: license ?? fallback?.license ?? null,
      url: fallback?.url || `https://www.npmjs.com/package/${pkg.name}${pkg.version ? `/v/${pkg.version}` : ''}`,
      where: [where],
      texts,
    });
  }
  return { components: sortComponents(components), problems };
}

// ------------------------------------------------------------------------------------------ documents

export const sortComponents = (components: NoticeComponent[]): NoticeComponent[] =>
  components.sort(
    (a, b) =>
      a.name.localeCompare(b.name) || String(a.version).localeCompare(String(b.version), undefined, { numeric: true }),
  );

/** Components of several parts as one list: one entry per name and version, every place it is in. */
export function mergeComponents(...parts: NoticeComponent[][]): NoticeComponent[] {
  const out = new Map<string, NoticeComponent>();
  for (const c of parts.flat()) {
    const key = noticePackageId(c);
    const have = out.get(key);
    if (!have) out.set(key, { ...c, where: [...c.where] });
    else {
      for (const w of c.where) if (!have.where.includes(w)) have.where.push(w);
      if (!have.texts.length) have.texts = c.texts;
    }
  }
  return sortComponents([...out.values()]);
}

/** The same components, each said to be in `where` (a runtime's components inside an app output). */
export const placedAt = (components: NoticeComponent[], where: string): NoticeComponent[] =>
  components.map((c) => ({ ...c, where: [where] }));

const label = (c: NoticeComponent) => (c.version ? `${c.name} ${c.version}` : c.name);

/** The list, then each component with its license texts. Identical texts are printed once. */
export function renderComponents(components: NoticeComponent[]): string[] {
  const rule = '='.repeat(80);
  const out: string[] = [];
  for (const c of components) out.push(`- ${label(c)} [${c.license}]: ${c.where.join(', ')}`);
  const seen = new Map<string, string>();
  for (const c of components) {
    out.push('', rule, label(c), `License: ${c.license}`);
    if (c.url) out.push(`Source: ${c.url}`);
    if (c.source) out.push(`Source code: ${c.source}`);
    out.push(`In: ${c.where.join(', ')}`);
    for (const t of c.texts) {
      const text = t.text.trim();
      out.push('', `--- ${t.title} ---`);
      if (!text) continue;
      const digest = createHash('sha256').update(text).digest('hex');
      if (seen.has(digest)) out.push(`(The same text as ${seen.get(digest)} above.)`);
      else {
        seen.set(digest, `${t.title} of ${label(c)}`);
        out.push(text);
      }
    }
  }
  return out;
}

/** THIRD_PARTY_NOTICES.txt of an app output (`title`: what it is, e.g. "MyApp.app"). */
export function renderOutput({
  title,
  generator,
  components,
}: {
  title: string;
  generator: string;
  components: NoticeComponent[];
}): string {
  return (
    [
      `THIRD-PARTY NOTICES: ${title}`,
      `Generated by ${generator} from the components in this output. Do not edit.`,
      '',
      'This output contains the components below, each licensed by its authors under its own terms',
      '(reproduced after the list).',
      '',
      ...renderComponents(components),
    ].join('\n') + '\n'
  );
}

/** Writes THIRD_PARTY_NOTICES.txt and .json into `dir`; returns their paths. */
export function writeOutputNotices(
  dir: string,
  { title, generator, components }: { title: string; generator: string; components: NoticeComponent[] },
): { txt: string; json: string } {
  mkdirSync(dir, { recursive: true });
  const txt = join(dir, NOTICES);
  const json = join(dir, NOTICES_JSON);
  writeFileSync(txt, renderOutput({ title, generator, components }));
  writeFileSync(json, JSON.stringify({ format: NOTICES_FORMAT, title, generator, components }, null, 1) + '\n');
  return { txt, json };
}

/** The components of a THIRD_PARTY_NOTICES.json; throws when it is not one. */
export function readNoticesJson(file: string): NoticeComponent[] {
  let doc: any;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e: any) {
    throw new Error(`${file} cannot be read (${e.message})`);
  }
  if (doc?.format !== NOTICES_FORMAT || !Array.isArray(doc.components))
    throw new Error(`${file} is not a THIRD_PARTY_NOTICES.json (format ${NOTICES_FORMAT})`);
  return doc.components;
}

// ------------------------------------------------------------------------------------------ the app's own entries

/**
 * bake.config.ts `notices`: the app's own entries, [{ name, version?, license, url?, file }] with
 * `file` a license text relative to the app. Throws one error naming every problem.
 */
export function appEntries(raw: unknown, root: string): NoticeComponent[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw))
    throw new Error('bake.config.ts notices must be a list of { name, license, file, version?, url? }');
  const errors: string[] = [];
  const out: NoticeComponent[] = [];
  raw.forEach((e: any, i: number) => {
    const at = `notices[${i}]${typeof e?.name === 'string' ? ` (${e.name})` : ''}`;
    if (!e || typeof e !== 'object' || Array.isArray(e)) return errors.push(`${at} must be an object`);
    for (const key of Object.keys(e))
      if (!['name', 'version', 'license', 'url', 'file'].includes(key))
        errors.push(`${at}: unknown key ${key} (name, version, license, url, file)`);
    for (const key of ['name', 'license', 'file'])
      if (typeof e[key] !== 'string' || !e[key].trim()) errors.push(`${at}: ${key} is required`);
    for (const key of ['version', 'url'])
      if (e[key] !== undefined && typeof e[key] !== 'string') errors.push(`${at}: ${key} must be a string`);
    if (typeof e.file !== 'string') return;
    const file = resolve(root, e.file);
    if (!existsSync(file) || !statSync(file).isFile())
      return errors.push(`${at}: file ${e.file} not found (a license text, relative to bake.config.ts)`);
    const text = read(file);
    if (!text.trim()) return errors.push(`${at}: ${e.file} is empty`);
    out.push({
      name: e.name,
      version: e.version ?? null,
      license: e.license,
      url: e.url ?? '',
      where: ['the app'],
      texts: [{ title: e.file, text }],
    });
  });
  if (errors.length) throw new Error(`bake.config.ts notices:\n  ${errors.join('\n  ')}`);
  return out;
}

// ------------------------------------------------------------------------------------------ the check

/** Components an output must list, from what it contains (a runtime, Hermes, the VC++ runtime, fonts, a JS bundle). */
export const REQUIRED = {
  hermes: 'Hermes JavaScript engine (with JSI)',
  rustStd: 'Rust standard library',
  bakeNative: 'BakeNative',
  vcRuntime: 'Microsoft Visual C++ runtime',
  geist: 'Geist and Geist Mono fonts',
  libcxx: 'LLVM libc++ (C++ standard library)',
  formatjs: 'FormatJS Hermes Intl',
  cldr: 'Unicode CLDR language data',
};

function walk(dir: string, out: string[] = [], base = dir): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    out.push(relative(base, p).split('\\').join('/'));
    if (e.isDirectory() && !e.isSymbolicLink()) walk(p, out, base);
  }
  return out;
}

/**
 * What the output in `dir` contains that needs a notice, found from its files: [{ component, because }].
 * A runtime (a BakeNative framework, the Hermes VM, libbakenative.so, an executable next to the
 * Hermes DLLs): BakeNative, Hermes and the Rust standard library. The VC++ runtime DLLs: their
 * notice. Geist font files: Geist. A JS bundle: the renderer package named by manifest.json.
 */
export function expectedComponents(dir: string): { component: string; because: string }[] {
  const files = walk(dir);
  const has = (re: RegExp) => files.find((f) => re.test(f));
  const out: { component: string; because: string }[] = [];
  const need = (component: string, because: string | undefined) => {
    if (because && !out.some((o) => o.component === component)) out.push({ component, because });
  };
  const runtime =
    has(/(^|\/)BakeNative(Kit|AppKit)\.framework$/) ??
    has(/(^|\/)hermesvm\.(framework|dll)$/) ??
    has(/(^|\/)libbakenative\.so$/) ??
    has(/(^|\/)bakenative_hermes\.dll$/);
  need(REQUIRED.bakeNative, runtime);
  need(REQUIRED.hermes, runtime);
  need(REQUIRED.rustStd, runtime);
  need(REQUIRED.libcxx, has(/(^|\/)libbakenative\.so$/));
  need(REQUIRED.vcRuntime, has(/(^|\/)(msvcp|vcruntime)\d[^/]*\.dll$/i));
  need(REQUIRED.geist, has(/(^|\/)Geist(Mono)?(-Italic)?-Variable[^/]*\.(ttf|woff2?)$/));
  // The FormatJS library and its language data (bake.config.ts `locales`): the host gets this file with them.
  const intl = has(/(^|\/)FormatJS_NOTICES\.html$/);
  need(REQUIRED.formatjs, intl);
  need(REQUIRED.cldr, intl);
  for (const m of files.filter((f) => /(^|\/)manifest\.json$/.test(f))) {
    try {
      const manifest = JSON.parse(readFileSync(join(dir, m), 'utf8'));
      if (manifest.octane) need('octane', m);
      if (manifest.react) need('react', m);
    } catch {}
  }
  return out;
}

/**
 * Problems with the notices of the output in `dir` (`at`: where they are, default `dir`): [] when
 * THIRD_PARTY_NOTICES.txt and .json are there, list the same components, every component has a
 * license text, and every component the output's files call for (expectedComponents) is listed.
 */
export function checkOutputNotices(
  dir: string,
  { at = dir, expect = [] }: { at?: string; expect?: string[] } = {},
): string[] {
  const problems: string[] = [];
  const txt = join(at, NOTICES);
  const json = join(at, NOTICES_JSON);
  if (!existsSync(txt)) problems.push(`${txt} is missing`);
  let components: NoticeComponent[] = [];
  try {
    components = readNoticesJson(json);
  } catch (e: any) {
    problems.push(e.message);
  }
  const text = existsSync(txt) ? readFileSync(txt, 'utf8') : '';
  for (const c of components) {
    if (!c.texts?.some((t) => t.text?.trim())) problems.push(`${c.name} ${c.version ?? ''}: no license text`);
    if (text && !text.includes(`\n- ${label(c)} [${c.license}]: `))
      problems.push(`${NOTICES} does not list ${label(c)}`);
  }
  const names = new Set(components.map((c) => c.name));
  for (const { component, because } of [
    ...expectedComponents(dir),
    ...expect.map((component) => ({ component, because: 'expected' })),
  ])
    if (!names.has(component)) problems.push(`${component} is not listed (the output has ${because})`);
  return problems;
}
