// Which permissions a bundle needs, and which ones the app still has to decide in bake.config.ts.
import { missingPermissions, type ResolvedPermissions } from '@bake-native/codegen';
import {
  declaredPermissions,
  type InstalledNativePart,
  installedPermissionProblems,
  isPermissionTarget,
  refusedPermissions,
} from './installed-permissions.ts';

/** One call the bundle makes to a native module (nativeBundleUses). */
export interface NativeCall {
  module: string | null;
  /** The member it names; null when the bundle does not say which one. */
  member?: string | null;
  /** The bundle does not name the module either: this is one of all that it can be. */
  open?: boolean;
  file?: string;
  line?: number;
}

/** A view that the app shows. The place is where it does. */
export interface ShownView {
  label: string;
  permissions: readonly string[];
  file?: string;
  line?: number;
}

type Member = { name: string; permissions?: readonly string[] };
export type CalledSpec = { permissions?: readonly string[]; members: readonly Member[] };

interface CalledPermissions {
  /**
   * By permission, the first use that surely needs it: a view on screen, a call that names a member with it, or a call
   * of a module that needs it for every member. `src/App.tsx:4 calls native.Audio.startRecording`.
   */
  clear: Map<string, string>;
  /** By permission, the first call that does not say which member it means, but can reach one with it. */
  unclear: Map<string, string>;
}

function calledPermissions(
  calls: readonly NativeCall[],
  specs: ReadonlyMap<string, CalledSpec>,
  views: readonly ShownView[],
): CalledPermissions {
  const clear = new Map<string, string>();
  const unclear = new Map<string, string>();
  const add = (found: Map<string, string>, permissions: readonly string[] = [], text: string) => {
    for (const permission of permissions) if (!found.has(permission)) found.set(permission, text);
  };
  for (const { label, permissions, file, line } of views)
    add(clear, permissions, `${file ? `${file}:${line}` : 'the app'} shows ${label}`);
  for (const { module, member: called, open, file, line } of calls) {
    const spec = module === null ? undefined : specs.get(module);
    if (!spec) continue;
    const name = `native.${module}`;
    const place = `${file}:${line}`;
    const guess = `${place} does not name the native ${open ? 'module' : 'member'} it calls, so it can be ${name}`;
    // Every member needs the permissions of the module, so it does not matter which one the call means.
    if (open) add(unclear, spec.permissions, guess);
    else add(clear, spec.permissions, `${place} calls ${called ? `${name}.${called}` : name}`);
    for (const member of spec.members) {
      if (!called) add(unclear, member.permissions, `${guess}.${member.name}`);
      else if (member.name === called) add(clear, member.permissions, `${place} calls ${name}.${called}`);
    }
  }
  for (const permission of clear.keys()) unclear.delete(permission);
  return { clear, unclear };
}

const MAC_DEV_HOST =
  "`bake dev` runs BakeNative's own app, which has none of your app's texts, so macOS may refuse the call or end the program. ";

export interface PermissionFindings {
  /** Permissions of the parts in use: `requires.permissions` of the manifest. */
  required: string[];
  /** Permissions that a call may need, but the bundle does not say so. */
  unclear: string[];
  errors: { permission: string; message: string }[];
  warnings: string[];
}

/**
 * A view on screen and a call that names its member need the permission: without it the build stops. A call that names
 * only the module stops the build for a permission of the whole module. Any other call can mean a part that needs
 * nothing, so it stops nothing: the app gets what it gets for an unused part (installed-permissions.ts).
 */
export function permissionFindings(
  target: string,
  {
    calls,
    specs,
    views,
    parts,
    config,
    dev = false,
  }: {
    calls: readonly NativeCall[];
    specs: ReadonlyMap<string, CalledSpec>;
    /** The views on screen, of the app and of the registry. */
    views: readonly ShownView[];
    /** The native parts in the binary, in use or not. */
    parts: readonly InstalledNativePart[];
    config?: ResolvedPermissions;
    /** `bake dev`. A desktop app runs there in BakeNative's own host, so a missing entry changes nothing yet. */
    dev?: boolean;
  },
): PermissionFindings {
  const called = calledPermissions(calls, specs, views);
  const required = [...called.clear.keys()].sort();
  const unclear = [...called.unclear.keys()].sort();
  const found = { required, unclear, errors: [], warnings: [] };
  if (!isPermissionTarget(target)) return found;
  const line = (permission: string) => `\`permissions: { ${permission}: 'Explain why the app needs ${permission}.' }\``;
  const errors = missingPermissions(required, declaredPermissions(target, config)).map((permission) => {
    const call = called.clear.get(permission);
    const refused = refusedPermissions(target, config).includes(permission);
    return {
      permission,
      message:
        call && refused
          ? `${call}, which needs the permission "${permission}", but bake.config.ts sets \`${permission}: false\`. ` +
            `Replace \`false\` with the reason, as in ${line(permission)}, or remove it from the code.`
          : `permission "${permission}" is required by the ${target} bundle, but bake.config.ts does not declare it. ` +
            `Add ${line(permission)} to bake.config.ts (or inside targets for ${target}).`,
    };
  });
  const later = dev && (target === 'mac' || target === 'windows') ? errors.splice(0) : [];
  if (errors.length) return { ...found, errors };
  const open = installedPermissionProblems(target, parts, required, config).map(({ permission, message }) => {
    const call = called.unclear.get(permission);
    return { permission, message: call ? `${message} ${call}.` : message };
  });
  // A module that only the host app has is not among the parts.
  const byHost = unclear
    .filter((permission) => !parts.some((part) => part.permissions.includes(permission)))
    .filter(
      (permission) =>
        installedPermissionProblems(target, [{ label: '', permissions: [permission] }], [], config).length,
    )
    .map(
      (permission) =>
        `${called.unclear.get(permission)}, which needs the permission "${permission}". bake.config.ts does not declare it. ` +
        `Add ${line(permission)}, or \`permissions: { ${permission}: false }\` to end this warning.`,
    );
  return target === 'ios'
    ? { ...found, errors: open, warnings: byHost }
    : {
        ...found,
        warnings: [
          ...later.map(({ message }) => `${message} ${target === 'mac' ? MAC_DEV_HOST : ''}\`bake build\` stops here.`),
          ...open.map((problem) => problem.message),
          ...byHost,
          ...((target === 'mac' && config?.mac?.notes) || []),
        ],
      };
}
