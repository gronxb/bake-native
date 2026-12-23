// Counts native commits, `resize` and `safeArea` in the host sources of this worktree. Only for the
// probe: moves.sh runs it on each set of sources and restores them at the end.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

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
edit('BakeViewportPublisher.kt', 'viewportRequests.resizesSent++', 'viewportRequests.resizesSent++; Probe735.resized(this)');
edit(
  'BakeViewportPublisher.kt',
  'publishViewportAfterNativeCall() else sendEvent("safeArea", null)',
  'publishViewportAfterNativeCall() else { Probe735.safeArea(this); sendEvent("safeArea", null) }',
);
edit(
  'BakeRootInputAndIme.kt',
  '    val visible = overlapPx > 0 || imeBottomInsetPx > 0 ||',
  '    Probe735.told(state, overlapPx)\n    val visible = overlapPx > 0 || imeBottomInsetPx > 0 ||',
);
// The report at rest is no event of the keyboard, and it always comes after the last movement.
if (readFileSync(dir + 'BakeRootInputAndIme.kt', 'utf8').includes('fun BakeNativeRootView.reportKeyboardAtRest()')) {
  edit(
    'BakeRootInputAndIme.kt',
    `    emitKeyboardEvent(
        state = if (open) "didShow" else "didHide", overlapPx = overlap, progress = if (open) 1f else 0f,
    )`,
    `    Probe735.atRest = true
    emitKeyboardEvent(
        state = if (open) "didShow" else "didHide", overlapPx = overlap, progress = if (open) 1f else 0f,
    )
    Probe735.atRest = false`,
  );
}
const hasWatch = existsSync(dir + 'BakeRootPlaceWatch.kt');
writeFileSync(
  dir + 'Probe735.kt',
  `package com.bakenative

/** What the probe of #735 reads. Written by probes/735/count.mjs, never committed. */
object Probe735 {
    var resizes = 0
    var safeAreas = 0
    /** What the page is told, with the values it reads then. */
    val told = ArrayList<String>()

    private fun values(root: BakeNativeRootView) =
        "page \${root.viewportHDp} dp, insets \${root.windowSafeTopPx}/\${root.windowSafeBottomPx} px"

    internal fun resized(root: BakeNativeRootView) {
        resizes++
        told.add("resize " + values(root))
    }

    internal fun safeArea(root: BakeNativeRootView) {
        safeAreas++
        told.add("safeArea " + values(root))
    }

    /** Top of the root in the window and height of the page (dp) at each commit. */
    val commits = ArrayList<Pair<Int, Float>>()

    internal fun committed(root: BakeNativeRootView, pageDp: Float) {
        commits.add(IntArray(2).also { root.getLocationInWindow(it) }[1] to pageDp)
    }

    /** Overlap that each keyboard event gave the page, and when. */
    class Told(val state: String, val overlapPx: Int, val atMs: Long, val atRest: Boolean)
    /** True while the root reports the overlap once more, because it came to rest. */
    internal var atRest = false
    val keyboard = ArrayList<Told>()

    internal fun told(state: String, overlapPx: Int) {
        keyboard.add(Told(state, overlapPx, android.os.SystemClock.uptimeMillis(), atRest))
    }

    /** What the root would say now, and the keyboard's own height. */
    fun overlapPx(root: BakeNativeRootView): Int = root.computeImeOverlapPx()
    fun imePx(root: BakeNativeRootView): Int = root.imeBottomInsetPx

    fun reset() {
        keyboard.clear()
        resizes = 0
        safeAreas = 0
        told.clear()
        commits.clear()
    }

    /** The work of one drawn frame for a root that rests. */
    fun beforeDraw(root: BakeNativeRootView): Boolean = ${hasWatch ? 'root.placeWatch.onPreDraw()' : 'true'}
    /** Why that work does not include the walk to the window. Null if it does. */
    fun whyNoLook(root: BakeNativeRootView): String? = ${
      hasWatch
        ? `listOfNotNull(
        "it still moves".takeIf { root.placeWatch.placement.moves },
        "it got no insets".takeIf { root.windowBars == null },
        "no bars, window ${'$'}{root.windowBars?.windowPx?.toList()}".takeIf { root.windowBars?.none == true },
        "it is ${'$'}{root.devState.visibilityTracker.currentState}"
            .takeIf { root.devState.visibilityTracker.currentState != "visible" },
        "it has no runtime".takeIf { root.nativeHandle == 0L },
    ).joinToString().ifEmpty { null }`
        : '"this side has no watch"'
    }

    fun pageDp(root: BakeNativeRootView): Float = root.viewportHDp
    fun insetTopPx(root: BakeNativeRootView): Int = root.windowSafeTopPx
    fun insetBottomPx(root: BakeNativeRootView): Int = root.windowSafeBottomPx
}
`,
);
