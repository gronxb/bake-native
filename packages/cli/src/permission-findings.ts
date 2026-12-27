// Which permissions a bundle needs, and which ones the app still has to decide in bake.config.ts.
import { missingPermissions, type ResolvedPermissions } from '@bake-native/codegen';
import { type InstalledNativePart, installedPermissionProblems } from './installed-permissions.ts';

/** One call the bundle makes to a native module (nativeBundleUses). */
export interface NativeCall {
  module: string | null;
  /** The member it names; null when the bundle does not say which one. */
  member?: string | null;
  file?: string;
  line?: number;
}

type Member = { name: string; permissions?: readonly string[] };
export type CalledSpec = { permissions?: readonly string[]; members: readonly Member[] };

/** The permissions a bundle needs for its calls. */
export function calledPermissions(calls: readonly NativeCall[], specs: ReadonlyMap<string, CalledSpec>): string[] {
  const needed = new Set<string>();
  for (const call of calls) {
    const spec = call.module === null ? undefined : specs.get(call.module);
    if (!spec) continue;
    for (const p of spec.permissions ?? []) needed.add(p);
    for (const m of spec.members)
      if (!call.member || m.name === call.member) for (const p of m.permissions ?? []) needed.add(p);
  }
  return [...needed].sort();
}

export interface PermissionFindings {
  /** Permissions of the parts in use: `requires.permissions` of the manifest. */
  required: string[];
  errors: { permission: string; message: string }[];
  warnings: string[];
}

export function permissionFindings(
  target: string,
  {
    calls,
    specs,
    views,
    parts,
    config,
  }: {
    calls: readonly NativeCall[];
    specs: ReadonlyMap<string, CalledSpec>;
    /** Permissions of the views on screen. */
    views: readonly string[];
    /** The native parts in the binary, in use or not. */
    parts: readonly InstalledNativePart[];
    config?: ResolvedPermissions;
  },
): PermissionFindings {
  const required = [...new Set([...calledPermissions(calls, specs), ...views])].sort();
  if (target !== 'ios' && target !== 'android') return { required, errors: [], warnings: [] };
  const errors = missingPermissions(required, config?.declared ?? []).map((permission) => ({
    permission,
    message:
      `permission "${permission}" is required by the ${target} bundle, but bake.config.ts does not declare it. ` +
      `Add \`permissions: { ${permission}: 'Explain why the app needs ${permission}.' }\` to bake.config.ts (or inside targets for ${target}).`,
  }));
  if (errors.length) return { required, errors, warnings: [] };
  const open = installedPermissionProblems(target, parts, required, config);
  return target === 'ios'
    ? { required, errors: open, warnings: [] }
    : { required, errors: [], warnings: open.map((problem) => problem.message) };
}
