// Views BakeNative brings itself (`WebView`, `CameraView`) on a target whose host has none. Runs on the
// final bundle, so a use behind a BAKE_TARGET branch is already gone.
import { SUPPORT } from './support.ts';
import { viewUses, type BundleChunk, type ViewUse } from './view-uses.ts';

interface BuiltinViewEntry {
  id: string;
  targets: string[];
  why: string;
  instead: string;
}

/** `customViews` in native-support.json, without its comment. */
export const BUILTIN_VIEW_SUPPORT: Record<string, BuiltinViewEntry> = /* @__PURE__ */ (() =>
  Object.fromEntries(Object.entries<any>(SUPPORT.customViews).filter(([name]) => !name.startsWith('$'))))();

export interface BuiltinViewIssue<Chunk extends BundleChunk = BundleChunk> extends Omit<ViewUse<Chunk>, 'view'> {
  id: string;
  subject: string;
  message: string;
}

/**
 * Live uses of built-in views that `target` has no implementation of. `own` holds the names the app
 * implements itself.
 */
export function builtinViewIssues<Chunk extends BundleChunk>(
  chunks: readonly Chunk[],
  target: string,
  own: ReadonlySet<string> = new Set(),
): BuiltinViewIssue<Chunk>[] {
  const missing = Object.keys(BUILTIN_VIEW_SUPPORT).filter(
    (name) => !BUILTIN_VIEW_SUPPORT[name]!.targets.includes(target) && !own.has(name),
  );
  return viewUses(chunks, new Set(missing)).map(({ view, chunk, start }) => {
    const { id, why, instead } = BUILTIN_VIEW_SUPPORT[view]!;
    return {
      chunk,
      start,
      id,
      subject: view,
      message: `${view} is not available on ${target}: ${why}. Instead: ${instead} (${id}).`,
    };
  });
}
