// SwiftUI components draw only on iOS: one left in another target's bundle fails the
// build (ui-swift-ui-target). `bake build` decides that after tree shaking, so a component reached
// only through a branch on import.meta.env.BAKE_TARGET (in its own file or the importing one) is
// not in the bundle. A `bake dev` bundle keeps every module the app imports (React Fast Refresh
// registers each component, and Rolldown does not fold another module's constants into a branch),
// so its own findings are not that answer. `bake dev` asks the `bake build` bundle instead, and
// rebuilds in full whenever a hot patch touches a module that can reach the SwiftUI code it settled.
import { SWIFT_UI_TARGETS } from '@bake-native/compiler';
import type { BuildFinding, SwiftImport } from './build-checks.ts';

export const SWIFT_UI_RULE = 'ui-swift-ui-target';

/** A finding as `throwErrors` reports it (the shape a failed build throws). */
export type ThrownFinding = { rule?: string; message: string; loc: { file: string; line: number; column: number } };

/**
 * The app files a dev build reports SwiftUI in on this target: React's ui-swift-ui-target
 * findings (each module checked as written), and Octane's imports of its SwiftUI module (the dev
 * bundle has no whole-app view of which of its components render). Empty where SwiftUI runs.
 */
export function swiftUiSuspects(target: string, errors: readonly BuildFinding[], imports: readonly SwiftImport[]) {
  if (SWIFT_UI_TARGETS.includes(target)) return [];
  const files = [...errors.filter((e) => e.id === SWIFT_UI_RULE).map((e) => e.file), ...imports.map((i) => i.file)];
  return [...new Set(files)];
}

/** `dev` with its ui-swift-ui-target findings replaced by those of the `bake build` bundle. */
export function withBuildSwiftUiFindings(dev: BuildFinding[], build: readonly ThrownFinding[]): BuildFinding[] {
  return [
    ...dev.filter((e) => e.id !== SWIFT_UI_RULE),
    ...build
      .filter((e) => e.rule === SWIFT_UI_RULE)
      .map((e) => ({
        file: e.loc.file,
        line: e.loc.line,
        column: e.loc.column + 1,
        id: SWIFT_UI_RULE,
        message: e.message,
      })),
  ];
}

/**
 * The findings `run` (a `bake build` of the same sources) throws, or [] when it builds. Anything
 * else it throws is rethrown.
 */
export async function buildFindings(run: () => Promise<unknown>): Promise<ThrownFinding[]> {
  try {
    await run();
    return [];
  } catch (e: any) {
    if (Array.isArray(e?.errors)) return e.errors;
    throw e;
  }
}

/** The modules that import one of `targets`, directly or through others, and `targets` themselves. */
export function reaching(imports: ReadonlyMap<string, Iterable<string>>, targets: Iterable<string>): Set<string> {
  const importers = new Map<string, string[]>();
  for (const [from, tos] of imports) for (const to of tos) importers.set(to, [...(importers.get(to) ?? []), from]);
  const out = new Set<string>();
  const queue = [...targets];
  while (queue.length) {
    const next = queue.pop()!;
    if (out.has(next)) continue;
    out.add(next);
    queue.push(...(importers.get(next) ?? []));
  }
  return out;
}
