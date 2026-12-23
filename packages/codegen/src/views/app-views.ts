// The app's own views (`native/<name>/` with a spec that extends NativeView) in a build: whether a
// target has an implementation, what a build says when it has none, and the spec signatures.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUILTIN_VIEWS } from '@bake-native/core/host';
import { desktopViewDefinition } from '../registry/files.ts';
import type { AppModule } from '../registry/types.ts';
import { readViewSpec } from './ts-spec.ts';

type View = Pick<AppModule, 'name' | 'module' | 'dir' | 'files'>;

const FILES: Record<string, (view: View) => string> = {
  ios: (v) => `${v.module}.ios.swift`,
  android: (v) => `${v.module}.kt`,
  mac: (v) => `${v.name.replaceAll('-', '_')}.rs`,
  windows: (v) => `${v.name.replaceAll('-', '_')}.rs`,
  web: (v) => `${v.module}.web.ts`,
};
const EXTENSIONS: Record<string, RegExp> = {
  ios: /\.swift$/,
  android: /\.kt$/,
  mac: /\.rs$/,
  windows: /\.rs$/,
  web: /\.web\.[cm]?[jt]sx?$/,
};

/**
 * How `view` is drawn on `target`: by its own `native` code, or by a `portable` fallback made of
 * primitives. Null when the target has neither.
 */
export function appViewImplementation(
  view: View,
  target: string,
  read = (path: string) => readFileSync(join(view.dir, path), 'utf8'),
): 'native' | 'portable' | null {
  const desktop = target === 'mac' || target === 'windows';
  const native = view.files.some(
    (f) =>
      f.role === 'impl' &&
      EXTENSIONS[target]?.test(f.path) &&
      // A Rust file names both desktop targets once it has a view factory.
      (desktop ? desktopViewDefinition(read(f.path)) : f.platforms.includes(target)),
  );
  if (native) return 'native';
  return view.files.some((f) => /\.portable\.tsx?$/.test(f.path)) ? 'portable' : null;
}

/** The build error for a shown view that `target` cannot draw. */
export function appViewIssue(view: View, target: string) {
  const id = `view-${view.name}`;
  return {
    id,
    subject: view.module,
    message:
      `${view.module} has no ${target} implementation in native/${view.name}. ` +
      `Instead: add native/${view.name}/${FILES[target]!(view)}, or show the view only where it exists: ` +
      `branch on import.meta.env.BAKE_TARGET (${id}).`,
  };
}

/**
 * Whether BakeNative draws `view`, not the app: a registry entry (`locked`) on mobile has an empty
 * class, and an entry without code for the target adds nothing.
 */
export function drawnByBakeNative(view: View, target: string, locked: boolean): boolean {
  if (!BUILTIN_VIEWS.includes(view.module)) return false;
  const mobile = target === 'ios' || target === 'android';
  return (mobile && locked) || appViewImplementation(view, target) !== 'native';
}

/** Spec signatures by view name: `requires.views` of a bundle that shows `views`. */
export function appViewSignatures(views: readonly View[]): Record<string, string> {
  return Object.fromEntries(
    views
      .map((view) => {
        const file = `${view.module}.native.ts`;
        const spec = view.files.find((f) => f.path.split('/').at(-1) === file)?.path ?? file;
        return [
          view.module,
          readViewSpec(readFileSync(join(view.dir, spec), 'utf8'), `native/${view.name}/${spec}`).signature,
        ] as const;
      })
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}
