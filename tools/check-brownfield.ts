#!/usr/bin/env node
// The Brownfield app lists its Signal Engine catalog from one definition:
// examples/brownfield-catalog.json, read only through examples/brownfield-catalog.ts by
// examples/ios-brownfield (build-octane.sh) and examples/android-brownfield (make.ts). Fails when
//   - the definition is invalid (ids, renderers, sections, order, toolkits, example dirs, skip
//     reasons), or an example lacks src/App.tsx or src/App.tsrx;
//   - a shared or native example source renders HTML document tags;
//   - rows or bundles on one platform differ from the other's beyond the definition's
//     skip entries (each one names why; the goal is none);
//   - the app's id or name differs between the definition's APP, the Xcode project and the Gradle
//     build, or the bundle folder is not in the app;
//   - a shell keeps a list of its own: a build script without the generator or with literal
//     bundle rows, or a catalog title / description as a string literal in the app's sources;
//   - a generated examples.json of a catalog build (App/Bundles/ on iOS,
//     build/bundles/ on Android, when they exist) differs from the definition, or a
//     bundle it lists is not built.
//   node tools/check-brownfield.ts        (also a test: tools/check-brownfield.test.ts, pnpm check)
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import support from '../packages/core/src/native-support.json' with { type: 'json' };
import {
  APP,
  PLATFORMS,
  RENDERER,
  RENDERERS,
  bundles,
  examplesJson,
  exceptions,
  problems,
  rows,
} from '../examples/brownfield-catalog.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { parseSync } = createRequire(new URL('../packages/compiler/package.json', import.meta.url))('@tsrx/oxc/parser');

// The native manifest gives replacements for document tags. Document metadata and
// roots are also HTML, even when the compiler only gives a generic diagnostic.
const html = new Set([
  ...Object.entries(support.elements.unsupported)
    .filter(([tag, spec]) => !('svg' in spec) && !tag.startsWith('bake-'))
    .map(([tag]) => tag),
  'html',
  'head',
  'body',
  'base',
  'link',
  'meta',
  'script',
  'noscript',
  'style',
  'title',
  'area',
  'map',
  'bdi',
  'bdo',
  'data',
  'rp',
  'rt',
  'ruby',
  'wbr',
]);

/** One diagnostic per element, including markup in conditional branches and Octane blocks. */
export function documentTags(file: string, source: string): string[] {
  if (!source.includes('<')) return [];
  // Prefer TypeScript for .ts (angle-bracket casts), but also check JSX in .ts and .js.
  let parsed = parseSync(file, source);
  if (parsed.errors.length && /\.[jt]s$/.test(file)) parsed = parseSync(file + 'x', source);
  if (parsed.errors.length) return [`${file}: cannot check markup: ${parsed.errors[0].message}`];

  const findings: string[] = [];
  function visit(node: any, svg: boolean) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'JSXElement') {
      const name = node.openingElement.name;
      if (name.type === 'JSXIdentifier') {
        const tag = name.name;
        svg ||= tag === 'svg' || tag === 'Svg';
        const primitive = file.endsWith('x') && support.elements.authoring.includes(tag);
        if (html.has(tag) && !primitive && !(svg && tag === 'title')) {
          const line = source.slice(0, node.start).split('\n').length;
          findings.push(`${file}:${line}: HTML document tag <${tag}>; use a BakeNative primitive`);
        }
      }
    }
    for (const child of Object.values(node)) visit(child, svg);
  }
  visit(parsed.program, false);
  return findings;
}

/** The two shells: where their build script, sources and generated catalogs (one per tab) are. */
export const APPS = {
  ios: {
    script: 'examples/ios-brownfield/build-octane.sh',
    sources: 'examples/ios-brownfield/App',
    ext: '.swift',
    out: (renderer) => `examples/ios-brownfield/${RENDERER[renderer].ios}`,
    // The native screen of each embedded row, by its id.
    screens: 'examples/ios-brownfield/App/CatalogViewController.swift',
    branch: (id) => `case "${id}":`,
  },
  android: {
    script: 'examples/android-brownfield/make.ts',
    sources: 'examples/android-brownfield/app/src',
    ext: '.kt',
    out: (renderer) => `examples/android-brownfield/build/${RENDERER[renderer].android}`,
    screens: 'examples/android-brownfield/app/src/main/kotlin/com/bakenative/examples/brownfield/CatalogActivity.kt',
    branch: (id) => `"${id}" ->`,
  },
};

/** Where the app's id and name and the tabs' bundle folders are declared, besides the definition. */
const DECLARED = {
  project: 'examples/ios-brownfield/project.yml',
  gradle: 'examples/android-brownfield/app/build.gradle.kts',
  manifest: 'examples/android-brownfield/app/src/main/AndroidManifest.xml',
};

/** A literal bundle row of the old inline lists: `name|examples/dir|...` at a line start or after `EXAMPLES="`. */
const LITERAL_ROW = /(^|EXAMPLES=["']?)[a-z0-9-]+\|(examples|tests)\/[^|\s]+\|/m;

/** Files of a React port's src/ that are its own code; any other file with a twin is a copy. */
const CODE = /\.(tsx?|jsx?|css)$/;

function files(dir, ext) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && e.name.endsWith(ext))
    .map((e: any) => join(e.parentPath ?? e.path, e.name));
}

/** Every finding for the repository at `root` (definition `def`): { problems, notes }. */
export function check({
  root = repo,
  def = JSON.parse(readFileSync(join(root, 'examples/brownfield-catalog.json'), 'utf8')),
} = {}) {
  const out = [];
  const notes = [];
  const defProblems = problems(def, { root });
  if (defProblems.length) return { problems: defProblems.map((p) => `examples/brownfield-catalog.json: ${p}`), notes };

  // Each tab lists the same rows on both platforms, in the same order, from the same bundles, but
  // for the definition's skip entries.
  const skipped = exceptions(def);
  for (const e of skipped) notes.push(`exception: ${e.id} (${e.renderer}) is not on ${e.missing}: ${e.why}`);
  for (const app of RENDERERS) {
    const strip = (p) =>
      rows(p, def, { renderer: app }).map((r) => `${r.id}|${r.section}|${r.order}|${r.bundle}|${r.example}`);
    // Rows of e2e builds only (`e2e`) are not in a catalog build: the apps add them under --e2e.
    const all = def.rows.filter((r) => !r.e2e && r.renderer === app).map((r) => r.id);
    for (const p of PLATFORMS) {
      const ids = new Set(rows(p, def, { renderer: app }).map((r) => r.id));
      for (const id of all) {
        if (!ids.has(id) && !skipped.some((e) => e.id === id && e.renderer === app && e.missing === p))
          out.push(`${p}: the ${app} tab's row ${id} is missing without a skip.${p} reason`);
      }
      const built = new Set(bundles(p, def, { renderer: app }).map((b) => b.example));
      for (const r of def.rows)
        if (r.renderer === app && !r.skip?.[p] && !r.e2e && !built.has(r.example))
          out.push(`${p}: ${r.example} is not among the ${app} tab's bundles`);
    }
    const [a, b] = PLATFORMS.map((p) =>
      strip(p).filter((l) => !skipped.some((e) => e.renderer === app && l.startsWith(`${e.id}|`))),
    );
    if (a.join('\n') !== b.join('\n'))
      out.push(`the ${app} tab lists different rows on ios and android: ${a.join(', ')} vs ${b.join(', ')}`);
  }

  // The app's id and name: the definition's, in the Xcode project and the Gradle build; each tab's
  // bundle folder is in the app (an iOS folder reference, an Android asset folder).
  const read = (f) => (existsSync(join(root, f)) ? readFileSync(join(root, f), 'utf8') : '');
  const project = read(DECLARED.project);
  const gradle = read(DECLARED.gradle);
  if (!project.includes(`PRODUCT_BUNDLE_IDENTIFIER: ${APP.id}`))
    out.push(`${DECLARED.project}: PRODUCT_BUNDLE_IDENTIFIER is not ${APP.id}`);
  if (!project.includes(`CFBundleDisplayName: ${APP.name}`))
    out.push(`${DECLARED.project}: CFBundleDisplayName is not ${APP.name}`);
  if (!gradle.includes(`applicationId = "${APP.id}"`)) out.push(`${DECLARED.gradle}: applicationId is not ${APP.id}`);
  if (!read(DECLARED.manifest).includes(`android:label="${APP.name}"`))
    out.push(`${DECLARED.manifest}: android:label is not ${APP.name}`);
  for (const r of RENDERERS) {
    if (!project.includes(`- path: ${RENDERER[r].ios}\n`))
      out.push(`${DECLARED.project}: no folder reference ${RENDERER[r].ios} (the ${r} tab's bundles)`);
    if (!gradle.includes(`"${RENDERER[r].android}"`))
      out.push(`${DECLARED.gradle}: no asset folder ${RENDERER[r].android} (the ${r} tab's bundles)`);
  }

  // Each embedded row has its native screen in both shells (a branch on its id), and the Kotlin
  // sources name no example (the iOS app's test and trace launches still default to one).
  const embedded = [...new Set(def.rows.filter((r) => r.section === 'embedded').map((r) => r.id))];
  const screens = [...new Set(def.rows.filter((r) => r.section === 'screen').map((r) => r.id))];
  const rel = (f) => f.slice(root.length + 1).replaceAll('\\', '/');
  const examples = new Set<string>(def.rows.map((r) => r.example));
  const markup: string[] = [];
  for (const example of examples) {
    for (const file of files(join(root, example, 'src'), '').sort()) {
      const path = rel(file);
      if (!/\.(tsx?|tsrx|jsx?)$/.test(path) || /\/README|\.(test|web)\.|\.d\.ts$/.test(path)) continue;
      markup.push(...documentTags(path, readFileSync(file, 'utf8')));
    }
  }
  if (markup.length) out.push(...markup);
  else notes.push(`0 HTML document tags in ${def.rows.length} rows (${examples.size} examples)`);
  // A hand-written set of rows for a flag (`promoExamples: Set<String> = ["norrow"]`, `setOf("norrow")`).
  const flagged = [
    ...new Set(def.rows.filter((r) => r.promo || r.edgeToEdge || r.gallery || r.nativeModules).map((r) => r.id)),
  ];
  const flagList = (id) =>
    new RegExp(`(promo|edgeToEdge|gallery|nativeModules)\\w*\\s*(:[^=\\n]*)?=\\s*(setOf\\(|\\[)[^\\n]*"${id}"`);
  for (const app of Object.values(APPS)) {
    const text = readFileSync(join(root, app.screens), 'utf8');
    for (const id of embedded)
      if (!text.includes(app.branch(id)))
        out.push(`${app.screens}: no screen for the embedded row ${id} (${app.branch(id)})`);
    for (const f of files(join(root, app.sources), app.ext)) {
      const src = readFileSync(f, 'utf8');
      for (const id of flagged)
        if (flagList(id).test(src))
          out.push(
            `${rel(f)}: lists ${id} by hand: promo, edgeToEdge, gallery and nativeModules come from examples.json`,
          );
    }
  }
  for (const f of files(join(root, APPS.android.sources), APPS.android.ext)) {
    const src = readFileSync(f, 'utf8');
    for (const id of screens)
      if (src.includes(`"${id}"`)) out.push(`${rel(f)}: names the example "${id}": the rows come from examples.json`);
  }

  // No list of their own in the shells.
  const titles = [
    ...new Set(
      def.rows
        .flatMap((r) => [
          r.title,
          r.description,
          ...PLATFORMS.flatMap((p) => [
            r.toolkit ? `${r.title} in ${r.toolkit[p]}` : null,
            r[p]?.title,
            r[p]?.description,
          ]),
        ])
        .filter(Boolean),
    ),
  ];
  for (const app of Object.values(APPS)) {
    const script = readFileSync(join(root, app.script), 'utf8');
    if (!script.includes('brownfield-catalog.ts'))
      out.push(`${app.script}: does not read the catalog through examples/brownfield-catalog.ts`);
    // A rule by an example's name (the fonts are the definition's: the flags field of a row).
    const byName = script.match(/"\$name" !?= [a-z][a-z0-9-]*/);
    if (byName) out.push(`${app.script}: a rule by example name (${byName[0]}): the catalog's fields say it`);
    if (LITERAL_ROW.test(script))
      out.push(
        `${app.script}: has a literal bundle row (${script.match(LITERAL_ROW)[0]}…): the list is examples/brownfield-catalog.json`,
      );
    for (const f of files(join(root, app.sources), app.ext)) {
      const text = readFileSync(f, 'utf8');
      for (const t of titles) {
        if (text.includes(`"${t}"`))
          out.push(`${rel(f)}: the catalog text "${t}" as a literal: rows come from examples.json`);
      }
    }
  }

  // A React port's copies of its Octane twin's files (media in src/, specs in native/) are the
  // same bytes as the twin's.
  const octane = new Set(def.rows.filter((r) => r.renderer === 'octane').map((r) => r.example));
  for (const port of new Set<string>(
    def.rows.filter((r) => r.renderer === 'react' && r.example.endsWith('/react')).map((r) => r.example),
  )) {
    const twin = dirname(port);
    if (!octane.has(twin)) continue;
    for (const [dir, own] of [
      ['src', (f) => CODE.test(f)],
      ['native', () => false],
    ] as [string, (f: string) => boolean][]) {
      for (const f of files(join(root, port, dir), '')) {
        const path = relative(join(root, port, dir), f);
        const from = join(root, twin, dir, path);
        if (own(path) || !existsSync(from)) continue;
        if (!readFileSync(f).equals(readFileSync(from)))
          out.push(
            `${port}/${dir}/${path.replaceAll('\\', '/')}: differs from ${twin}/${dir}/${path.replaceAll('\\', '/')}, the file it copies (copy it again)`,
          );
      }
    }
  }

  // Generated catalogs of earlier builds (when they exist) == the definition.
  for (const [p, shell] of Object.entries(APPS)) {
    for (const app of RENDERERS) {
      const dir = shell.out(app);
      const file = join(root, dir, 'examples.json');
      if (!existsSync(file)) {
        notes.push(`${p}: no ${dir}/examples.json (the ${app} tab is not built here): generated catalog not compared`);
        continue;
      }
      let list;
      try {
        list = JSON.parse(readFileSync(file, 'utf8'));
      } catch (e) {
        out.push(`${dir}/examples.json: ${e.message}`);
        continue;
      }
      // iOS builds test lists too (build-octane.sh BAKE_EXAMPLES, BAKE_APP: no sections); Android does not.
      if (p === 'ios' && !list.some((e) => e.section)) {
        notes.push(`${p}: ${dir}/examples.json is a test list (no sections): not compared`);
        continue;
      }
      const want = JSON.parse(examplesJson(p, def, { renderer: app }));
      const head = list.slice(0, want.length);
      if (JSON.stringify(head) !== JSON.stringify(want)) {
        const diff = want
          .map((w, i) =>
            JSON.stringify(w) === JSON.stringify(head[i]) ? null : `${w.name} (built: ${head[i]?.name ?? 'missing'})`,
          )
          .filter(Boolean);
        out.push(`${dir}/examples.json differs from the definition: ${diff.join(', ')} (rebuild: ${shell.script})`);
      }
      if (list.length > want.length)
        notes.push(
          `${p}: ${dir}/examples.json has ${list.length - want.length} test row(s) after the catalog (e2e build, BAKE_EXTRA_EXAMPLES, make.ts --extra)`,
        );
      for (const bdl of bundles(p, def, { renderer: app })) {
        if (!existsSync(join(root, dir, bdl.bundle, 'app.hbc')))
          out.push(
            `${dir}/${bdl.bundle}/app.hbc is missing: ${bdl.example} is not in the ${p} build of the ${app} tab`,
          );
      }
    }
  }
  return { problems: out, notes };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { problems: p, notes } = check();
  for (const n of notes) console.log(`  note: ${n}`);
  if (p.length) {
    for (const x of p) console.error(`  ✗ ${x}`);
    process.exit(1);
  }
  const count = (platform) =>
    RENDERERS.map((renderer) => `${rows(platform, undefined, { renderer }).length} ${renderer}`).join(' + ');
  console.log(
    `  ✓ Brownfield catalog: iOS ${count('ios')} rows, Android ${count('android')}, ${exceptions().length} exceptions`,
  );
}
