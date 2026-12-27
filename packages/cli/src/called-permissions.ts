// The permissions of the native members that a bundle calls (`@permission` in the module specs).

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
