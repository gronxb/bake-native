import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { mergeNativeDeps, nativeDepLibraries } from '../deps/merge.ts';
import { readNativeDeps } from '../deps/parse.ts';
import { stripComments } from '../impl-check.ts';
import { viewFiles } from '../views/emit.ts';
import { readViewSpec } from '../views/ts-spec.ts';
import { sameNameIssues, sharedTypeIdIssues } from './view-names.ts';
import { BUILTIN_VIEWS } from '@bake-native/core/host';
import {
  FAMILY,
  type AppModuleSource,
  type AppModuleUnit,
  type RegistrationView,
} from './types.ts';

/** The implementation files of `file` names on `target` (not tests). */
const LANG: Record<string, (p: string) => boolean> = {
  ios: (p) => /\.swift$/.test(p) && !/\.mac\.swift$/.test(p),
  mac: (p) => /\.swift$/.test(p) && !/\.ios\.swift$/.test(p),
  android: (p) => /\.kt$/.test(p),
  windows: (p) => /\.rs$/.test(p),
};
const TEST = /(Tests?\.swift|Test\.kt|_test\.rs)$/;

/** A module's implementation files on `target` (paths relative to its folder; no tests). */
export function targetFiles<T extends { path: string }>(files: readonly T[], target: string): T[] {
  const pick = LANG[target];
  return pick ? files.filter((f) => pick(f.path) && !TEST.test(f.path) && !f.path.split('/').includes('tests')) : [];
}

/**
 * The native dependencies of the app modules with an implementation on `target` and of the app
 * views linked there, merged for its host family: { modules, all, libraries }.
 */
export function targetNativeDeps(
  target: string,
  app: readonly AppModuleSource[],
  views: readonly RegistrationView[] = [],
): { modules: Record<string, any>; all: Record<string, any>; libraries: any[] } {
  const family = FAMILY[target]!;
  const modDeps = app.filter((m) => m.deps && targetFiles(m.files, target).length).map((m) => m.deps);
  const viewDeps = family === 'windows' ? [] : views.filter((v) => v.unit?.app && v.unit.deps).map((v) => v.unit.deps);
  const all = mergeNativeDeps([...modDeps, ...viewDeps], family);
  // Shaped as one manifest (`{ apple: ... }`), like a view's own dependencies.
  return {
    modules: { [family]: mergeNativeDeps(modDeps, family) },
    all: { [family]: all },
    libraries: nativeDepLibraries(all, family),
  };
}

/**
 * The entries of `catalog` that a binary for `target` has: the host's own views and each view of the app with code
 * for the target, rendered or not. A `rendered` view stays in the list without code, so its build fails.
 */
export function installedViews<
  T extends { name: string; source: string; targets: readonly string[]; build?: Record<string, any> },
>(root: string, catalog: readonly T[], target: string, rendered: readonly string[] = []): T[] {
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((e) => (statSync(join(dir, e)).isDirectory() ? files(join(dir, e)) : [join(dir, e)]));
  return catalog.filter((view) => {
    if (!view.targets.includes(target)) return false;
    if (view.source !== 'app' || rendered.includes(view.name)) return true;
    const dir = join(root, view.build?.[FAMILY[target]!]?.path ?? '');
    // A folder package.json names and that is not there is an error of its own (appViewUnit).
    if (!existsSync(dir)) return true;
    return targetFiles(
      files(dir).map((path) => ({ path: relative(dir, path).replaceAll('\\', '/') })),
      target,
    ).length > 0;
  });
}

/**
 * The build unit of a view the app declares itself (`native/views/<Name>.native.ts`, its
 * implementation at package.json "bakenative".views.<Name>.<family>), for `target`.
 */
export function appViewUnit(root: string, entry: any, target: string): any {
  const family = FAMILY[target];
  const build = entry.build?.[family!];
  if (entry.source !== 'app' || !build || (family !== 'apple' && family !== 'android')) return build;
  const spec = readViewSpec(readFileSync(join(root, entry.file), 'utf8'), entry.file);
  if (family === 'android' && spec.commands.length) {
    throw new Error(
      `${entry.file}: app-declared Android native views cannot declare commands. Use props and events for Android, or branch on import.meta.env.BAKE_TARGET.`,
    );
  }
  const dir = join(root, build.path);
  if (!existsSync(dir))
    throw new Error(
      `${entry.file}: package.json "bakenative".views.${spec.name}.${family} is ${build.path}, which does not exist`,
    );
  const walk = (d: string): string[] =>
    readdirSync(d)
      .sort()
      .flatMap((e) =>
        statSync(join(d, e)).isDirectory() ? walk(join(d, e)) : [relative(dir, join(d, e)).split('\\').join('/')],
      );
  const files = targetFiles(
    walk(dir).map((path) => ({ path })),
    target,
  ).map((f) => ({ path: f.path, text: readFileSync(join(dir, f.path), 'utf8') }));
  const decl = new RegExp(
    `\\bclass\\s+(\\w+)\\s*(?:\\([^)]*\\))?\\s*:\\s*[^{]*\\b(?:${spec.name}ViewSpec|BakeNativeCustomView)\\b`,
  );
  const file = files.find((f) => decl.test(stripComments(f.text)));
  const cls = file && decl.exec(stripComments(file.text))?.[1];
  const language = family === 'android' ? 'Kotlin' : 'Swift';
  // Its native dependencies: <Name>.native.json next to the spec.
  const deps = readNativeDeps(root, join(root, entry.file), { family });
  if (!cls)
    throw new Error(
      `${build.path}: no ${target} ${language} file declares a class that subclasses ${spec.name}ViewSpec`,
    );
  if (family === 'android') {
    const pkg = /^\s*package\s+([\w.]+)/m.exec(file.text)?.[1];
    const base = viewFiles(spec, { source: basename(entry.file) }).find((f) => f.path === `${spec.name}ViewSpec.kt`)!;
    return { app: true, class: pkg ? `${pkg}.${cls}` : cls, files: [base, ...files], deps };
  }
  return {
    app: true,
    product: `BakeNativeAppView${spec.name}`,
    specModule: `BakeNativeAppView${spec.name}Spec`,
    class: cls,
    spec,
    files,
    deps,
  };
}

/**
 * The app modules on `target`: [{ name, module, files, class?, rust? }] sorted by module name,
 * with only this target's implementation files.
 */
export function appUnits(target: string, app: readonly AppModuleSource[]): AppModuleUnit[] {
  const out: AppModuleUnit[] = [];
  for (const m of [...app].sort((a, b) => (a.module < b.module ? -1 : a.module > b.module ? 1 : 0))) {
    const files = targetFiles(m.files, target);
    // A registry module must have this target's implementation; an app module without one is
    // implemented by the host project (a brownfield screen's module) and only gets its contract.
    if (!files.length && m.locked) throw new Error(`native/${m.name}: ${m.module} has no ${target} implementation`);
    if (!files.length) continue;
    const unit: AppModuleUnit = { name: m.name, module: m.module, locked: !!m.locked, files, deps: m.deps ?? null };
    if (target === 'android') {
      // The class is <Module>Module in the package of the file that declares it.
      const decl = new RegExp(`\\bclass\\s+${m.module}Module\\b`);
      const file = files.find((f) => decl.test(f.text));
      if (!file) throw new Error(`native/${m.name}: no Kotlin file declares class ${m.module}Module`);
      const pkg = /^\s*package\s+([\w.]+)/m.exec(file.text)?.[1];
      unit.class = pkg ? `${pkg}.${m.module}Module` : `${m.module}Module`;
      // A constructor that takes the view's Context gets it.
      const parameters = /(?:\s+(?:(?:public|internal)\s+)?constructor)?\s*\([^)]*\bContext\b/;
      unit.context = new RegExp(decl.source + parameters.source).test(file.text);
    }
    if (target === 'windows') {
      if (files.length !== 1)
        throw new Error(`native/${m.name}: one Rust file per module (has ${files.map((f) => f.path).join(', ')})`);
      unit.rust = `app_${m.name.replaceAll('-', '_')}`;
    }
    out.push(unit);
  }
  return out;
}

/** UIKit and Android custom views. Desktop hosts register their GPUI implementations separately. */
export function appCustomViewUnits(target: string, views: readonly AppModuleSource[]): AppModuleUnit[] {
  const issues = [...sameNameIssues(views), ...sharedTypeIdIssues(views)];
  if (issues.length) throw new Error(issues.join('\n'));
  if (target !== 'ios' && target !== 'android') return [];
  const out: AppModuleUnit[] = [];
  for (const m of [...views].sort((a, b) => (a.module < b.module ? -1 : a.module > b.module ? 1 : 0))) {
    // These registry entries ship empty override classes. Registering them would hide the built-in views.
    if (m.locked && BUILTIN_VIEWS.includes(m.module)) continue;
    const files = targetFiles(m.files, target);
    if (!files.length) continue;
    const decl = new RegExp(`\\bclass\\s+(${m.module}(?:View)?|Bake${m.module}(?:View)?)\\b`);
    const file = files.find((f) => decl.test(f.text));
    if (!file)
      throw new Error(
        `native/${m.name}: no ${target === 'ios' ? 'Swift' : 'Kotlin'} file declares class ${m.module}View`,
      );
    const cls = decl.exec(file.text)![1]!;
    const pkg = target === 'android' && /^\s*package\s+([\w.]+)/m.exec(file.text)?.[1];
    out.push({ ...m, locked: !!m.locked, files, class: pkg ? `${pkg}.${cls}` : cls, deps: m.deps ?? null });
  }
  return out;
}
