// Counts native commits, `resize` and `safeArea` in the host sources of this worktree. Only for the
// probe: moves.sh runs it on each set of sources and restores them at the end.
import { readFileSync, writeFileSync } from 'node:fs';

const dir = 'native/android/bakenative/src/main/kotlin/com/bakenative/';
function edit(file, from, to) {
  const source = readFileSync(dir + file, 'utf8');
  if (source.split(from).length !== 2) throw new Error(`${file}: expected once: ${from}`);
  writeFileSync(
    dir + file,
    source.replace(from, () => to),
  );
}
edit(
  'BakeRootBindings.kt',
  '= withDeferredListSync { nativeCommit(h, wDp, hDp, dpr) }',
  '= withDeferredListSync { Probe735.committed(this, hDp); nativeCommit(h, wDp, hDp, dpr) }',
);
edit('BakeViewportPublisher.kt', 'viewportRequests.resizesSent++', 'viewportRequests.resizesSent++; Probe735.resizes++');
edit(
  'BakeViewportPublisher.kt',
  'publishViewportAfterNativeCall() else sendEvent("safeArea", null)',
  'publishViewportAfterNativeCall() else { Probe735.safeAreas++; sendEvent("safeArea", null) }',
);
writeFileSync(
  dir + 'Probe735.kt',
  `package com.bakenative

/** What the probe of #735 reads. Written by probes/735/count.mjs, never committed. */
object Probe735 {
    var resizes = 0
    var safeAreas = 0
    /** Top of the root in the window and height of the page (dp) at each commit. */
    val commits = ArrayList<Pair<Int, Float>>()

    internal fun committed(root: BakeNativeRootView, pageDp: Float) {
        commits.add(IntArray(2).also { root.getLocationInWindow(it) }[1] to pageDp)
    }

    fun reset() {
        resizes = 0
        safeAreas = 0
        commits.clear()
    }

    fun pageDp(root: BakeNativeRootView): Float = root.viewportHDp
    fun insetTopPx(root: BakeNativeRootView): Int = root.windowSafeTopPx
    fun insetBottomPx(root: BakeNativeRootView): Int = root.windowSafeBottomPx
}
`,
);
