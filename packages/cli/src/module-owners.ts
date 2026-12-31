// Who brings a native module on a target: the app and its host, or BakeNative. The one answer for the bundle
// (`__BAKE_NEW_MEMBERS__`), the build of the app's own sources and the needs that `bake release check` reads.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type AppModule, appModules, readLock } from '@bake-native/codegen';
import { hostMembers } from '@bake-native/compiler';
import { unavailableModules } from './build-checks.ts';
import { PACKAGED_TARGETS } from './build-modules.ts';
import { packageConfig, type PackageConfig } from './package.ts';

interface OwnerOptions {
  root: string;
  /** By target, what `bake package` builds. */
  appPackages?: Record<string, PackageConfig>;
}

/** The modules in native/. A view of the same name is no module. */
export const installedModules = (root: string): AppModule[] => appModules(root).filter((m) => m.kind !== 'view');

/** The app's modules that are written for other targets only. */
export const absentModules = (root: string, target: string): Set<string> =>
  unavailableModules(installedModules(root), target, readLock(root).modules);

/** Whether the app or its host has this member of its own, so that BakeNative's part does not count. */
export type Brings = (module: string, member: string) => boolean;

export function moduleBrings(
  target: string,
  { root, appPackages }: OwnerOptions,
  purpose: 'runtime' | 'update' = 'runtime',
): Brings {
  const absent = absentModules(root, target);
  // A spec is the whole module.
  const specs = new Set(
    installedModules(root)
      .map((m) => m.module)
      .filter((name) => !absent.has(name)),
  );
  const written = new Set<string>();
  // Only a phone app can live in a host of somebody else.
  const schema = PACKAGED_TARGETS.includes(target)
    ? ((appPackages?.[target] ?? packageConfig(root, absent))?.schema ?? hostSchema(root))
    : {};
  // The installed host can have fewer built-in members than the update's host declares.
  // Keep those calls in update requirements. Copied specs still own the whole module.
  const builtins = purpose === 'update' ? hostMembers(target) : undefined;
  for (const { name, members } of schema.modules ?? []) {
    if (absent.has(name)) continue;
    // Host module names can also be inherited properties such as "constructor".
    const builtinMembers = builtins && Object.hasOwn(builtins, name) ? builtins[name] : undefined;
    for (const member of members ?? []) {
      if (!builtinMembers?.includes(member.name)) written.add(`${name}.${member.name}`);
    }
  }
  return (module, member) => specs.has(module) || written.has(`${module}.${member}`);
}

/** native-modules.json of an app without a package entry. It names the members that the host brings. */
function hostSchema(root: string): { modules?: { name: string; members?: { name: string }[] }[] } {
  const file = join(root, 'native-modules.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}
