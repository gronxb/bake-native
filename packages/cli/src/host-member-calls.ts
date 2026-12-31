// Which members of the built-in modules a bundle calls: `requires.moduleMembers` of its manifest, for
// `bake release check`. A call of a member that no app on this target has is a warning of the build.
import { hostMembers, type UnclearMember } from '@bake-native/compiler';
import type { ObjectMethods } from './core-objects.ts';

/** One call of the bundle (callsOf in native-bundle.ts). */
export interface MemberCall {
  /** null: the code does not name the module. */
  module: string | null;
  member?: string | null;
  /** It goes through core's own object, and `member` is a method of that object. */
  object?: boolean;
  /** `hasNative('<module>.<member>')` holds there. */
  guarded?: boolean;
  /** The code does without the module. */
  optional?: boolean;
  noop?: boolean;
  /** One of the modules that a call without a name can mean: the call itself is in the list too. */
  open?: boolean;
  /** Only a question whether the module is there. */
  probe?: boolean;
  /** A module that is looked up and never used. */
  unused?: boolean;
  file: string;
  line: number;
  column?: number;
}

export interface MemberFindings {
  moduleMembers: Record<string, string[]>;
  unclearMembers: UnclearMember[];
  warnings: string[];
}

const OS: Record<string, string> = { ios: 'iOS', android: 'Android', mac: 'macOS', windows: 'Windows' };

/** The built-in modules of all targets. */
const KNOWN = new Set(Object.keys(OS).flatMap((target) => Object.keys(hostMembers(target))));

export function memberFindings(
  target: string,
  calls: readonly MemberCall[],
  /** Members that the app brings itself: `requires.native` and `requires.nativeModules` speak about them. */
  brings: (module: string, member: string) => boolean,
  objects: ReadonlyMap<string, ObjectMethods>,
): MemberFindings {
  const host = hostMembers(target);
  const desktop = target === 'mac' || target === 'windows';
  // A phone app from 0.13.0 does not name its members: the bundle knows only which ones came later
  // (`__BAKE_NEW_MEMBERS__`), so `hasNative` is true there for a name that no app ever had.
  const guards = (call: MemberCall) =>
    call.guarded && (desktop || Boolean(call.module && call.member && host[call.module]?.includes(call.member)));
  const called = new Map<string, Set<string>>();
  const unclear = new Map<string, UnclearMember>();
  /** One for each member and line: a check with `typeof` reads the member twice. */
  const warnings = new Map<string, string>();
  const need = (module: string, members: readonly string[]) => {
    if (!called.has(module)) called.set(module, new Set());
    for (const member of members) called.get(module)!.add(member);
  };
  for (const call of calls) {
    if (call.probe || call.open || call.unused || guards(call)) continue;
    const { file, line } = call;
    const modules = call.module === null ? Object.keys(host) : [call.module];
    for (const module of modules) {
      const has = host[module];
      const methods = call.object ? (objects.get(module) ?? {}) : undefined;
      // A property that core's object does not have reads `undefined` and calls nothing.
      const named = !call.member
        ? null
        : methods
          ? Object.hasOwn(methods, call.member)
            ? methods[call.member]!
            : []
          : [call.member];
      const members = named?.filter((name) => !brings(module, name));
      if (!members) {
        if (!has) continue;
        const all = methods ? [...new Set(Object.values(methods).flat())].filter((m) => has.includes(m)) : has;
        const ours = all.filter((name) => !brings(module, name));
        if (all.length && !ours.length) continue;
        need(module, ours);
        unclear.set(`${module} ${file}:${line}`, { module, file, line });
        continue;
      }
      if (has)
        need(
          module,
          members.filter((member) => has.includes(member)),
        );
      // Core's objects do without a missing module, and so does code that asks for it.
      else if (!KNOWN.has(module) || methods || call.optional || call.noop) continue;
      for (const member of members.filter((name) => !has?.includes(name))) {
        const effect = methods && desktop ? 'does nothing' : 'throws';
        const key = `${file}:${line} ${module}.${member}`;
        if (warnings.has(key)) continue;
        warnings.set(
          key,
          `${file}:${line}:${call.column ?? 1}: warning: \`${module}.${member}\` ${effect} on ${OS[target] ?? target}: ` +
            `BakeNative has no native part for it there. Put the call behind \`import.meta.env.BAKE_TARGET\``,
        );
      }
    }
  }
  const sorted = [...called].filter(([, members]) => members.size).sort(([a], [b]) => (a < b ? -1 : 1));
  return {
    moduleMembers: Object.fromEntries(sorted.map(([module, members]) => [module, [...members].sort()])),
    unclearMembers: [...unclear.values()],
    warnings: [...warnings.values()],
  };
}
