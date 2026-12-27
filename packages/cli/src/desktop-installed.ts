// What the prebuilt desktop host cannot take of the native parts an app has, called or not.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appViewModules } from '@bake-native/codegen';
import { inspectDesktopCustomRequirements, type CustomViewCandidate, type DesktopTarget } from './desktop-host-plan.ts';
import { resolveDesktopPluginUnits } from './desktop-plugin-build.ts';

/** The app's views of `native/<name>` with their sources: one with a Rust definition needs a host built from source. */
export function customViewCandidates(root: string): CustomViewCandidate[] {
  return appViewModules(root).map((v) => ({
    name: v.name,
    viewName: v.module ?? v.name,
    files: v.files.map((f) => ({ path: f.path, text: readFileSync(join(v.dir, f.path), 'utf8') })),
  }));
}

/** The warning of `bake build` and `bake dev` for what stops `bake package` with the prebuilt host, or null. */
export function prebuiltHostWarning(root: string, target: DesktopTarget): string | null {
  const plugins = resolveDesktopPluginUnits(root, target);
  const { reasons } = inspectDesktopCustomRequirements({
    target,
    availablePluginModules: plugins.units.map((u) => u.module),
    unsupportedPluginModules: plugins.unsupported,
    customViews: customViewCandidates(root),
  });
  if (!reasons.length) return null;
  return (
    `this app has ${reasons.join('; ')}. The prebuilt ${target} host runs without them, ` +
    `and \`bake package ${target}\` stops: pass \`--bakenative <checkout>\` there.`
  );
}
