#!/usr/bin/env node
// The Brownfield catalog (examples/brownfield-catalog.json): one app, Brownfield, built for iOS
// (examples/ios-brownfield) and Android (examples/android-brownfield). Both platforms group the same examples
// by interest, then offer the available renderers. The bundle folders remain renderer-specific.
//   APP                     { name (the shown name), id (iOS bundle id and Android application id) }
//   RENDERER                the bundle folders by renderer: { label,
//                           ios (the folder of its bundles in the iOS app), android (make.ts's output
//                           dir under build/ and the APK's asset folder) }
//   rows(platform, def, { renderer, e2e })  the rows a tab shows on a platform (every tab's without
//                           `renderer`), with the platform's own text (the row's ios / android:
//                           title, description, icon); e2e: with the rows of e2e builds only:
//                           { id, renderer, section, order, title (the embedded rows: "<title> in
//                           <toolkit>"), description, example, bundle, edgeToEdge, promo, gallery,
//                           fonts ({ geist, mono }: the catalog's Geist styles to build with), icon,
//                           pad (e2e rows: statements to pad app.hbc with) }
//   bundles(platform, def, { renderer })  the bundles of a tab, once each, in row order: { bundle,
//                           example, renderer, fonts }
//   examplesJson(platform, def, { renderer })  the generated examples.json of a tab (App/<Label>Bundle/
//                           examples.json on iOS, build/<renderer>/examples.json on Android)
//   problems(def)           what is wrong with a definition ([] when it is valid)
// CLI (build-octane.sh):
//   node examples/brownfield-catalog.ts <ios|android> bundles --renderer <octane|react> [--e2e]
//        bundle|example|title|description|flags lines (flags: own-font, mono: the row's fonts;
//        baked: a React row, whose first screen is always baked)
//   node examples/brownfield-catalog.ts <ios|android> embedded --renderer <octane|react>
//        the embedded section's bundle line
//   node examples/brownfield-catalog.ts <ios|android> json --renderer <octane|react> [--e2e]
//        examples.json
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const repo = resolve(here, '..');
export const PLATFORMS = ['ios', 'android'];
export const SECTIONS = ['screen', 'embedded'];
export const FILE = join(here, 'brownfield-catalog.json');

/** The app. The id is the iOS bundle id and the Android application id. */
export const APP = { name: 'Brownfield', id: 'com.bakenative.examples.brownfield' };
export const CATEGORIES = {
  apps: 'Apps',
  ui: 'UI components',
  a11y: 'Accessibility',
  input: 'Input & keyboard',
  layout: 'Layout & scrolling',
  navigation: 'Navigation',
  overlays: 'Dialogs & overlays',
  media: 'Images & video',
  motion: 'Motion & gestures',
  modules: 'Native modules',
  lifecycle: 'Lifecycle',
  embedded: 'Embedded screens',
};
export const RENDERER = {
  react: { label: 'React', ios: 'App/ReactBundle', android: 'react' },
  octane: { label: 'Octane', ios: 'App/OctaneBundle', android: 'octane' },
};
export const RENDERERS = Object.keys(RENDERER);
/** The source file that makes an example a React or an Octane app (`bake build` picks the renderer by it). */
export const ENTRY = { octane: 'App.tsrx', react: 'App.tsx' };
/** The native screens of the embedded rows: a row's id names one. */
export const EMBEDDED_SCREENS = ['order', 'home', 'offset-card'];

export function load(file = FILE) {
  const def = JSON.parse(readFileSync(file, 'utf8'));
  const p = problems(def);
  if (p.length) throw new Error(`${file}:\n  ${p.join('\n  ')}`);
  return def;
}

/** Every rule a definition must meet. */
export function problems(def, { root = repo } = {}) {
  const out = [];
  const rows = def?.rows;
  if (!Array.isArray(rows) || !rows.length) return ['rows: a non-empty array'];
  // Ids and bundles are a tab's own: the same id (`order`, `bouncing-balls`) may be in both tabs.
  const ids = new Set();
  const groups = new Map();
  const bundleExample = new Map();
  let last = -Infinity;
  for (const [i, r] of rows.entries()) {
    const at = `rows[${i}] (${r?.id ?? '?'})`;
    for (const k of ['id', 'title', 'description', 'example', 'bundle'])
      if (typeof r?.[k] !== 'string' || !r[k]) out.push(`${at}: ${k} is a non-empty string`);
    if (!RENDERERS.includes(r?.renderer))
      out.push(`${at}: renderer is ${RENDERERS.join(' or ')} (the tab that lists the row)`);
    if (!Object.hasOwn(CATEGORIES, r?.category)) out.push(`${at}: unknown category ${r?.category}`);
    const group = r?.group ?? r?.id;
    const previous = groups.get(group) ?? { category: r?.category, renderers: new Set() };
    if (typeof group !== 'string' || !group) out.push(`${at}: group must be a non-empty example id`);
    if (previous.category !== r?.category || previous.renderers.has(r?.renderer))
      out.push(`${at}: group ${group} needs one category and one row per renderer`);
    previous.renderers.add(r?.renderer);
    groups.set(group, previous);
    if (!SECTIONS.includes(r?.section)) out.push(`${at}: section is ${SECTIONS.join(' or ')}`);
    if (!Number.isInteger(r?.order) || r.order <= last)
      out.push(`${at}: order is an integer above the previous row's (${last})`);
    else last = r.order;
    const key = (v) => `${r?.renderer}:${v}`;
    if (ids.has(key(r?.id))) out.push(`${at}: id is used twice in the ${r?.renderer} tab`);
    ids.add(key(r?.id));
    if (r?.section === 'screen' && r.bundle !== r.id) out.push(`${at}: a screen row's bundle is its id`);
    if (r?.section === 'embedded') {
      for (const p of PLATFORMS)
        if (typeof r.toolkit?.[p] !== 'string' || !r.toolkit[p])
          out.push(`${at}: an embedded row names its toolkit.${p}`);
      if (!EMBEDDED_SCREENS.includes(r.id))
        out.push(`${at}: an embedded row's id is its native screen (${EMBEDDED_SCREENS.join(' or ')})`);
    }
    if (r?.gallery !== undefined && (r.gallery !== true || r.section !== 'embedded'))
      out.push(`${at}: gallery is true, on an embedded row only`);
    if (r?.haptics !== undefined && (r.haptics !== true || r.section !== 'screen'))
      out.push(`${at}: haptics is true, on a screen row only`);
    if (r?.imageAttachments !== undefined && (r.imageAttachments !== true || r.section !== 'screen'))
      out.push(`${at}: imageAttachments is true, on a screen row only`);
    if (r?.pushNotifications !== undefined && (r.pushNotifications !== true || r.section !== 'screen'))
      out.push(`${at}: pushNotifications is true, on a screen row only`);
    if (r?.nativeModules !== undefined && (r.nativeModules !== true || r.section !== 'screen'))
      out.push(`${at}: nativeModules is true, on a screen row only`);
    if (r?.perFragmentHeader !== undefined && (r.perFragmentHeader !== true || r.section !== 'screen'))
      out.push(`${at}: perFragmentHeader is true, on a screen row only`);
    if (r?.screenPresets !== undefined) {
      if (r.section !== 'screen' || !Array.isArray(r.screenPresets) || !r.screenPresets.length) {
        out.push(`${at}: screenPresets is a non-empty array, on a screen row only`);
      } else {
        for (const [j, p] of r.screenPresets.entries()) {
          if (typeof p?.title !== 'string' || !p.title)
            out.push(`${at}: screenPresets[${j}].title is a non-empty string`);
          if (typeof p?.screen !== 'string') out.push(`${at}: screenPresets[${j}].screen is a string`);
          if (p?.subtitle !== undefined && typeof p.subtitle !== 'string')
            out.push(`${at}: screenPresets[${j}].subtitle is a string`);
          if (p?.params !== undefined) {
            if (p.params === null || typeof p.params !== 'object' || Array.isArray(p.params)) {
              out.push(`${at}: screenPresets[${j}].params must be an object of strings`);
            } else {
              for (const [pk, pv] of Object.entries(p.params)) {
                if (typeof pv !== 'string') out.push(`${at}: screenPresets[${j}].params.${pk} must be a string`);
              }
            }
          }
          if (p?.holdHydration !== undefined && typeof p.holdHydration !== 'boolean')
            out.push(`${at}: screenPresets[${j}].holdHydration is true or false`);
        }
      }
    }
    if (typeof r?.example === 'string') {
      const exampleDir = join(root, r.example);
      const found = detectExampleRenderers(exampleDir);
      if (!found.length) out.push(`${at}: ${r.example} needs src/App.tsx (React) or src/App.tsrx (Octane)`);
      else if (RENDERERS.includes(r?.renderer) && !found.includes(r.renderer))
        out.push(
          `${at}: renderer is ${r.renderer} but ${r.example} has src/${ENTRY[found[0]]} (${found[0]}): list it in the ${found[0]} tab, or set renderer: ${found[0]}`,
        );
    }
    if (bundleExample.has(key(r?.bundle)) && bundleExample.get(key(r.bundle)) !== r.example)
      out.push(
        `${at}: bundle ${r.bundle} is built from ${bundleExample.get(key(r.bundle))} in another row of the ${r.renderer} tab`,
      );
    bundleExample.set(key(r?.bundle), r?.example);
    for (const [p, why] of Object.entries(r?.skip ?? {})) {
      if (!PLATFORMS.includes(p)) out.push(`${at}: skip.${p}: not a platform (${PLATFORMS.join(', ')})`);
      if (typeof why !== 'string' || why.length < 10) out.push(`${at}: skip.${p} says why the row is not on ${p}`);
    }
    for (const [k, v] of Object.entries(r?.fonts ?? {}))
      if (!['geist', 'mono'].includes(k) || typeof v !== 'boolean')
        out.push(`${at}: fonts.${k}: geist or mono, true or false`);
    for (const p of PLATFORMS) {
      for (const [k, v] of Object.entries(r?.[p] ?? {})) {
        if (!['title', 'description', 'icon'].includes(k) || typeof v !== 'string' || !v)
          out.push(`${at}: ${p}.${k}: title, description or icon, a non-empty string`);
      }
    }
    if (r?.promo !== undefined && typeof r.promo !== 'boolean') out.push(`${at}: promo is true or false`);
    if (r?.e2e !== undefined && !(Number.isInteger(r.e2e?.padStatements) && r.e2e.padStatements > 0))
      out.push(`${at}: e2e is { padStatements: <positive integer> }`);
    if (r?.e2e !== undefined && r.order <= Math.max(...rows.filter((q) => q?.e2e === undefined).map((q) => q?.order)))
      out.push(`${at}: an e2e row comes after every catalog row`);
    const known = new Set([
      'id',
      'renderer',
      'category',
      'group',
      'section',
      'order',
      'title',
      'description',
      'example',
      'bundle',
      'toolkit',
      'gallery',
      'nativeModules',
      'pushNotifications',
      'haptics',
      'imageAttachments',
      'perFragmentHeader',
      'screenPresets',
      'ios',
      'android',
      'edgeToEdge',
      'promo',
      'fonts',
      'skip',
      'e2e',
    ]);
    for (const k of Object.keys(r ?? {})) if (!known.has(k)) out.push(`${at}: unknown field ${k}`);
  }
  for (const renderer of RENDERERS) {
    const own = rows.filter((r) => r?.renderer === renderer && !r.e2e);
    if (!own.some((r) => r.section === 'screen')) out.push(`the ${renderer} tab: lists no screen row`);
  }
  if (rows.filter((r) => r?.gallery && !r.e2e).length > 1)
    out.push("gallery is on one embedded row at most (the home's BakeNative Navigation row)");
  if (rows.filter((r) => r?.pushNotifications).length > 1) out.push('only one screen can open from push notifications');
  if (rows.filter((r) => r?.nativeModules && !r.e2e).length > 1)
    out.push("nativeModules is on one screen row at most (the home's Native Modules tab)");
  return out;
}

/** Renderers declared by an example (`src/App.{tsx,tsrx}` or screen entries in `bake.config.*`). */
export function detectExampleRenderers(exampleDir) {
  const found = RENDERERS.filter((x) => existsSync(join(exampleDir, 'src', ENTRY[x])));
  if (found.length) return found;
  const cfgFile = ['bake.config.ts', 'bake.config.mts', 'bake.config.js', 'bake.config.mjs']
    .map((f) => join(exampleDir, f))
    .find((f) => existsSync(f));
  if (cfgFile) {
    const cfgText = readFileSync(cfgFile, 'utf8');
    if (/\bscreens\b/.test(cfgText)) {
      if (/\.tsx['"]/.test(cfgText)) found.push('react');
      if (/\.tsrx['"]/.test(cfgText)) found.push('octane');
    }
  }
  return found;
}

function rendererOf(renderer) {
  if (renderer !== undefined && !RENDERERS.includes(renderer)) throw new Error(`renderer: ${RENDERERS.join(' or ')}`);
  return renderer;
}

/**
 * The rows the `renderer` tab shows on `platform` (a row's skip.<platform> leaves it out); every
 * tab's without `renderer`. The rows of e2e builds only (`e2e`) come with `{ e2e: true }`, after the catalog's.
 */
export function rows(platform, def = load(), { renderer, e2e = false }: { renderer?: any; e2e?: boolean } = {}) {
  if (!PLATFORMS.includes(platform)) throw new Error(`platform: ${PLATFORMS.join(' or ')}`);
  rendererOf(renderer);
  return def.rows
    .filter((r) => !r.skip?.[platform] && (e2e || !r.e2e) && (renderer === undefined || r.renderer === renderer))
    .map((r) => ({
      id: r.id,
      renderer: r.renderer,
      category: r.category,
      group: r.group ?? r.id,
      section: r.section,
      order: r.order,
      title: r[platform]?.title ?? (r.section === 'embedded' ? `${r.title} in ${r.toolkit[platform]}` : r.title),
      description: r[platform]?.description ?? r.description,
      example: r.example,
      bundle: r.bundle,
      edgeToEdge: r.edgeToEdge === true,
      promo: r.promo === true,
      gallery: r.gallery === true,
      nativeModules: r.nativeModules === true,
      pushNotifications: r.pushNotifications === true,
      haptics: r.haptics === true,
      imageAttachments: r.imageAttachments === true,
      perFragmentHeader: r.perFragmentHeader === true,
      ...(Array.isArray(r.screenPresets) && r.screenPresets.length ? { screenPresets: r.screenPresets } : {}),
      // The catalog’s Geist theme (ios-brownfield/geist.css) unless the
      // example draws its own font; Geist Mono too where code is shown.
      fonts: { geist: r.fonts?.geist !== false, mono: r.fonts?.mono === true },
      ...(r[platform]?.icon ? { icon: r[platform].icon } : {}),
      ...(r.e2e ? { pad: r.e2e.padStatements } : {}),
    }));
}

/** The bundles of the `renderer` tab on `platform`, once each, in row order. */
export function bundles(platform, def = load(), { renderer, ...opts }: Record<string, any> = {}) {
  if (!rendererOf(renderer))
    throw new Error("bundles: name the renderer (octane or react): bundle names are a tab's own");
  const seen = new Map();
  for (const r of rows(platform, def, { renderer, ...opts }))
    if (!seen.has(r.bundle))
      seen.set(r.bundle, {
        bundle: r.bundle,
        example: r.example,
        renderer: r.renderer,
        fonts: r.fonts,
        ...(r.pad ? { pad: r.pad } : {}),
      });
  return [...seen.values()];
}

/** The rows that are on one platform only, with why: [{ id, renderer, on, missing, why }]. */
export function exceptions(def = load()) {
  return def.rows.flatMap((r) =>
    Object.entries(r.skip ?? {}).map(([p, why]) => ({
      id: r.id,
      renderer: r.renderer,
      missing: p,
      on: PLATFORMS.filter((q) => q !== p),
      why,
    })),
  );
}

/**
 * The examples.json of a tab: one entry per row. `name` is the bundle directory a screen row
 * opens (its id); an embedded row's `name` is its id (its native screen) and `bundle` the section's
 * bundle. `gallery`: the row's bundle also draws the BakeNative Navigation photo library.
 */
export function examplesJson(platform, def = load(), { renderer, ...opts }: Record<string, any> = {}) {
  if (!rendererOf(renderer)) throw new Error('examplesJson: name the renderer (octane or react)');
  const list = rows(platform, def, { renderer, ...opts }).map((r) => ({
    name: r.id,
    category: CATEGORIES[r.category],
    categoryOrder: Object.keys(CATEGORIES).indexOf(r.category),
    group: r.group,
    title: r.title,
    subtitle: r.description,
    section: r.section,
    bundle: r.bundle,
    edgeToEdge: r.edgeToEdge,
    promo: r.promo,
    ...(r.gallery ? { gallery: true } : {}),
    ...(r.nativeModules ? { nativeModules: true } : {}),
    ...(r.pushNotifications ? { pushNotifications: true } : {}),
    ...(r.haptics ? { haptics: true } : {}),
    ...(r.imageAttachments ? { imageAttachments: true } : {}),
    ...(r.perFragmentHeader ? { perFragmentHeader: true } : {}),
    ...(r.screenPresets ? { screenPresets: r.screenPresets } : {}),
    ...(r.icon ? { icon: r.icon } : {}),
  }));
  return JSON.stringify(list, null, 2) + '\n';
}

/**
 * A row outside the catalog, with every field both apps require: Android stops at a missing one,
 * iOS shows an empty tab. It is a whole screen in the first category.
 */
export function extraRow({ name, title, description }: { name: string; title: string; description: string }) {
  return {
    name,
    category: CATEGORIES.apps,
    categoryOrder: Object.keys(CATEGORIES).indexOf('apps'),
    group: name,
    title,
    subtitle: description,
    section: 'screen',
    bundle: name,
    edgeToEdge: false,
    promo: false,
  };
}

/** The rows of `<name>|<dir>|<title>|<description>` lines (BAKE_EXTRA_EXAMPLES); a description may hold a `|`. */
export function extraLines(text: string) {
  return text.split('\n').flatMap((line) => {
    const [name, , title, ...description] = line.split('|');
    return name && title ? [extraRow({ name, title, description: description.join('|') })] : [];
  });
}

/**
 * The examples.json of a test list (BAKE_EXAMPLES, BAKE_APP), from the `bundles` lines: the text
 * after a description is flags. Without a `section`, so check-brownfield.ts does not compare it.
 */
export function testListJson(text: string) {
  const list = text.split('\n').flatMap((line) => {
    const [name, dir, title, description] = line.split('|');
    if (!name || dir === undefined || title === undefined || description === undefined) return [];
    const { section: _, ...row } = extraRow({ name, title, description: description.replaceAll('\\"', '"') });
    return [row];
  });
  return JSON.stringify(list, null, 2) + '\n';
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  const [platform, what] = process.argv.slice(2);
  const argv = process.argv.slice(2);
  const renderer = argv.includes('--renderer') ? argv[argv.indexOf('--renderer') + 1] : undefined;
  const opts = { renderer, e2e: argv.includes('--e2e') };
  const line = (r) => {
    const flags = [
      ...(r.fonts.geist ? [] : ['own-font']),
      ...(r.fonts.mono ? ['mono'] : []),
      ...(r.renderer === 'react' ? ['baked'] : []),
    ].join(',');
    return `${r.bundle}|${r.example}|${r.title}|${r.description}|${flags}\n`;
  };
  if (!RENDERERS.includes(renderer)) {
    console.error(
      `usage: node examples/brownfield-catalog.ts <ios|android> <bundles|embedded|json|test-list> --renderer <${RENDERERS.join('|')}> [--e2e] [--extra <lines>]`,
    );
    process.exit(2);
  }
  if (what === 'bundles') {
    const byBundle = new Map();
    for (const r of rows(platform, undefined, opts)) if (!byBundle.has(r.bundle)) byBundle.set(r.bundle, r);
    for (const b of bundles(platform, undefined, opts)) process.stdout.write(line(byBundle.get(b.bundle)));
  } else if (what === 'embedded') {
    // The bundle line(s) of the tab's embedded section (build-octane.sh adds it to a one-app build).
    const seen = new Set();
    for (const r of rows(platform, undefined, opts).filter((x) => x.section === 'embedded')) {
      if (seen.has(r.bundle)) continue;
      seen.add(r.bundle);
      process.stdout.write(line(r));
    }
  } else if (what === 'json') {
    const extra = argv.includes('--extra') ? extraLines(argv[argv.indexOf('--extra') + 1] ?? '') : [];
    const json = examplesJson(platform, undefined, opts);
    process.stdout.write(extra.length ? JSON.stringify([...JSON.parse(json), ...extra], null, 2) + '\n' : json);
  } else if (what === 'test-list') {
    process.stdout.write(testListJson(readFileSync(0, 'utf8')));
  } else {
    console.error(
      'usage: node examples/brownfield-catalog.ts <ios|android> <bundles|embedded|json|test-list> --renderer <octane|react> [--e2e] [--extra <lines>]',
    );
    process.exit(2);
  }
}
