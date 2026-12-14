import { webBase } from './client.ts';
import { cppAndroidView, cppView } from './cpp.ts';
import { kotlinView } from './kotlin.ts';
import { rustView } from './rust.ts';
import { appleCpp, appleHeader, swiftInterop, swiftView } from './swift.ts';
import { isViewSpecFile, readViewSpec } from './ts-spec.ts';
import {
  ViewSpecError,
  byName,
  kebab,
  viewSnake,
  type ViewCatalogEntry,
  type ViewCatalogOptions,
  type ViewFilesOptions,
  type ViewIssue,
  type ViewSpec,
} from './types.ts';

/**
 * Every generated file of view `v` (from `parseViewSpec`): [{ path, text }], paths relative to
 * the output directory. `source`: the spec's file name for the headers. A pure function.
 */
export function viewFiles(
  v: ViewSpec,
  {
    clientFiles,
    source = `${v.name}.view.json`,
    web = `../${v.name}.web.js`,
    targets,
  }: ViewFilesOptions = {},
): { path: string; text: string }[] {
  // A view behind a built-in element (`element`) has no JS side: the element is the API.
  const js = v.element
    ? []
    : [
        ...(clientFiles ? clientFiles(v, { source, web, targets }) : []),
        { path: `${v.name}ElementBase.js`, text: webBase(v, source) },
      ];
  return [
    ...js,
    // Apple: two SwiftPM targets (docs/design/native-views.md §6): the Swift base with its
    // interop entry (`<Name>ViewSpec/`, built with `.interoperabilityMode(.Cxx)`, public API plain
    // Swift) and the C++ glue it imports internally (`<Name>ViewJSI/`, clang module <Name>ViewJSI).
    { path: `apple/${v.name}ViewSpec/${v.name}ViewSpec.swift`, text: swiftView(v, source) },
    { path: `apple/${v.name}ViewSpec/${v.name}ViewInterop.swift`, text: swiftInterop(v, source) },
    { path: `apple/${v.name}ViewJSI/include/${v.name}ViewJSIApple.h`, text: appleHeader(v, source) },
    { path: `apple/${v.name}ViewJSI/${v.name}ViewJSIApple.cpp`, text: appleCpp(v, source) },
    { path: `${v.name}ViewSpec.kt`, text: kotlinView(v, source) },
    { path: `${viewSnake(v.name)}_view_spec.rs`, text: rustView(v, source) },
    { path: `${v.name}ViewJSI.h`, text: cppView(v, source) },
    { path: `${v.name}ViewAndroid.h`, text: cppAndroidView(v, source) },
  ];
}

/** The views (by name) of the native view tags a bundle's live markup renders. */
export function usedViews(tags: Iterable<string>, catalog: readonly { tag: string; name: string }[]): string[] {
  const set = new Set(tags);
  return catalog
    .filter((v) => set.has(v.tag))
    .map((v) => v.name)
    .sort();
}

const APP_VIEW_TARGETS: Record<string, string[]> = { apple: ['ios', 'mac'], android: ['android'] };

/**
 * Every view an app can use: @bake-native/core's (native-support.json `views`) and the app's own
 * (`<root>/native/views/<Name>.native.ts`, implementations in `native/views/<kebab-name>/<family>`
 * unless overridden by package.json `bakenative.views.<Name>.<family>`).
 * Returns [{ name, tag, signature, file, id, targets, why, instead, build, source }] sorted by name.
 */
export function viewCatalog(
  root: string,
  { support, packageRoot, readFile, listDir, exists }: ViewCatalogOptions,
): ViewCatalogEntry[] {
  const out: ViewCatalogEntry[] = [];
  const seen = new Map<string, string>();
  const add = (v: ViewCatalogEntry) => {
    if (seen.has(v.name))
      throw new ViewSpecError('view-spec', v.file, `view ${v.name} is also declared by ${seen.get(v.name)}`);
    seen.set(v.name, v.file);
    out.push(v);
  };
  for (const [name, entry] of Object.entries<any>(support?.views ?? {})) {
    if (name.startsWith('$')) continue;
    const file = `${packageRoot}/${entry.spec}`;
    const specFile = `@bake-native/core/${entry.spec}`;
    const v = readViewSpec(readFile(file), specFile);
    if (v.name !== name)
      throw new ViewSpecError('view-spec', file, `native-support.json names it ${name}, the spec ${v.name}`);
    if ((entry.element ?? null) !== v.element)
      throw new ViewSpecError(
        'view-spec',
        file,
        `native-support.json gives ${name} element ${entry.element ?? 'none'}, the spec ${v.element ?? 'none'}`,
      );
    add({
      name,
      tag: v.tag,
      signature: v.signature,
      file: specFile,
      id: entry.id ?? `view-${kebab(name)}`,
      targets: ['web', ...(entry.targets ?? [])],
      why: entry.why,
      instead: entry.instead,
      build: entry.build ?? {},
      source: '@bake-native/core',
    });
  }
  const dir = `${root}/native/views`;
  if (exists(dir)) {
    let pkg: Record<string, any> = {};
    try {
      pkg = JSON.parse(readFile(`${root}/package.json`));
    } catch {}
    const impls: Record<string, any> = pkg?.bakenative?.views ?? {};
    for (const f of listDir(dir).filter(isViewSpecFile).sort()) {
      const v = readViewSpec(readFile(`${dir}/${f}`), `native/views/${f}`);
      const impl: Record<string, any> = impls[v.name] ?? {};
      const build: Record<string, { path: string }> = {};
      for (const fam of Object.keys(APP_VIEW_TARGETS)) {
        const path = `native/views/${kebab(v.name)}/${fam}`;
        if (typeof impl[fam] === 'string') build[fam] = { path: impl[fam] };
        else if (exists(`${root}/${path}`)) build[fam] = { path };
      }
      const targets = ['web', ...Object.keys(build).flatMap((fam) => APP_VIEW_TARGETS[fam]!)];
      add({
        name: v.name,
        tag: v.tag,
        signature: v.signature,
        spec: v,
        file: `native/views/${f}`,
        id: `view-${kebab(v.name)}`,
        targets,
        why: 'the app has no implementation for this target',
        instead: `implement the ${v.name} spec in native/views/${kebab(v.name)}/<family> or set bakenative.views.${v.name} in package.json, or branch on import.meta.env.BAKE_TARGET`,
        build,
        source: 'app',
      });
    }
  }
  return out.sort(byName);
}

/** A native bundle's view findings: each used view the target has no implementation of. */
export function viewIssues(
  used: readonly string[],
  catalog: readonly {
    name: string;
    tag: string;
    id: string;
    file: string;
    targets: readonly string[];
    source?: string;
    why?: string;
    instead?: string;
  }[],
  target: string,
): ViewIssue[] {
  const out: ViewIssue[] = [];
  for (const name of used) {
    const v = catalog.find((x) => x.name === name);
    if (!v || v.targets.includes(target)) continue;
    const windowsApp = target === 'windows' && v.source === 'app';
    const why = windowsApp ? 'the Windows host cannot register app-declared views' : v.why;
    const instead = windowsApp
      ? 'branch on import.meta.env.BAKE_TARGET and render a supported Windows alternative'
      : v.instead;
    out.push({
      id: v.id,
      file: v.file,
      line: 1,
      column: 1,
      subject: name,
      message: `<${v.tag}> (the ${name} view) is not supported on ${target}: ${why}. Instead: ${instead} (${v.id}).`,
    });
  }
  return out;
}

/** `requires.views` of a bundle: { <Name>: <signature> } of the views it uses. */
export function viewRequires(
  used: readonly string[],
  catalog: readonly { name: string; signature: string }[],
): Record<string, string> {
  return Object.fromEntries(used.map((n) => [n, catalog.find((v) => v.name === n)!.signature]));
}
