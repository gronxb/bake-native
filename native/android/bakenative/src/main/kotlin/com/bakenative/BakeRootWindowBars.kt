package com.bakenative

import android.view.View
import android.view.WindowInsets
import kotlin.math.max

/**
 * The bars of the window and the part of them that reached the root, as of the last dispatch. [reportedPx] are the
 * bars that the window itself reports. A host can give more, and then its larger value counts in [windowPx].
 */
internal class BakeWindowBars(
    val windowPx: IntArray, val reportedPx: IntArray, val givenPx: IntArray, var fresh: Boolean,
) {
    /** Nothing here can cover a root. */
    val none = windowPx.all { it <= 0 }
}

private fun BakeNativeRootView.readWindowBars(insets: WindowInsets): BakeWindowBars {
    val told = rootWindowInsets
    val given = extractSafeAreaInsetsPx(insets, told)
    val reported = extractSafeAreaInsetsPx(told, told)
    val window = IntArray(reported.size) { max(reported[it], given[it]) }
    val old = windowBars
    // Compose gives other insets at every place of a movement, so they count as new only without one.
    val new = old == null || !reported.contentEquals(old.reportedPx) ||
        (!given.contentEquals(old.givenPx) && placeWatch.placement.restsAt(laidOutPlaceInWindow()))
    // Until a layout or a drawn frame has seen them.
    return BakeWindowBars(window, reported, given, fresh = new || old?.fresh == true)
}

/**
 * Where the layout puts this view in its window, without translations or scales. Those belong to
 * animations: a returning action bar moves its content with `translationY`, and no layout follows
 * when the content arrives, so insets read from the moving place would stay wrong.
 *
 * Read in every frame, so both numbers are in one [placeOf] and nothing is allocated.
 */
internal fun View.laidOutPlaceInWindow(): Long {
    var x = left
    var y = top
    var ancestor = parent
    while (ancestor is View) {
        x += ancestor.left - ancestor.scrollX
        y += ancestor.top - ancestor.scrollY
        ancestor = ancestor.parent
    }
    return placeOf(x, y)
}

/** The bars that cover this root at [place], with or without [BakeNativeRootView.mount]. */
private fun BakeNativeRootView.barsOverRootPx(bars: BakeWindowBars, place: Long): IntArray {
    val window = rootView
    return barsOverRootPx(
        bars.windowPx, bars.givenPx, xOf(place), yOf(place), width, height, window.width, window.height,
    )
}

/**
 * The bars that cover this root, read at once for its first place, a new size and new bars. A root
 * that only moved keeps what it has until it rests ([takeSafeAreaAtRest]). One whose host moves it
 * after each layout keeps it until the draw ([takeSafeAreaBeforeDraw]).
 */
private fun BakeNativeRootView.windowSafeAreaPx(bars: BakeWindowBars): IntArray {
    val window = rootView
    // Insets can arrive before the first layout. The root has no place yet, and the layout asks again.
    if (width <= 0 || height <= 0 || window.width <= 0 || window.height <= 0) return bars.givenPx
    val place = laidOutPlaceInWindow()
    val placement = placeWatch.placement
    val reads = placement.readsAtOnce(place, width, height, window.width, window.height, bars.fresh)
    // New bars can come without a frame to draw, and they are new until one is drawn.
    if (placement.unchecked) invalidate()
    if (reads) return barsOverRootPx(bars, place)
    if (!placement.unchecked) placeWatch.look(place)
    return currentWindowSafeAreaPx()
}

internal fun BakeNativeRootView.onApplyWindowInsetsImpl(insets: WindowInsets) {
    applyImeWindowInsets(insets, rootImePx = windowImeBottomPx())
    val bars = readWindowBars(insets)
    windowBars = bars
    val safePx = windowSafeAreaPx(bars)
    if (!fitsContent && !safePx.contentEquals(currentWindowSafeAreaPx())) holdViewportUntilLayout()
    val resizesSent = viewportRequests.resizesSent
    if (!updateWindowSafeArea(safePx) || fitsContent) return
    if (!ignoresSafeArea) {
        screenStack?.syncPageHeaders()
        if (width > 0 && height > 0) {
            if (!viewportRequests.awaitingLayout) layoutRootChildren(width, height)
            syncViewportForSize(width, height)
        }
    }
    if (viewportRequests.resizesSent == resizesSent) notifyJsViewportChange()
    notifyJsSafeAreaChange()
}

/**
 * A layout with a new size, or the first one with new bars, says how much of the root they cover. JS
 * hears of new bars with the size they lead to; without new bars, the new size speaks for itself.
 */
internal fun BakeNativeRootView.updateSafeAreaForLayout() {
    val bars = windowBars ?: return
    if (!updateWindowSafeArea(windowSafeAreaPx(bars))) return
    screenStack?.syncPageHeaders()
    if (!bars.fresh || fitsContent) return
    // Both, as for insets that change before the layout: the commit of the new size publishes what is
    // noted here, and `resize` goes before `safeArea`.
    viewportRequests.resize = true
    viewportRequests.safeArea = true
}

/** The insets of a root whose host moved it after the layout that read them. Runs right before the draw. */
internal fun BakeNativeRootView.takeSafeAreaBeforeDraw(place: Long) {
    val bars = windowBars ?: return
    if (width > 0 && height > 0) takeSafeAreaOutsideLayout(barsOverRootPx(bars, place))
}

/** The insets of a root that rests after something else moved it. Runs in a frame callback. */
internal fun BakeNativeRootView.takeSafeAreaAtRest(place: Long) {
    val bars = windowBars ?: return
    val window = rootView
    if (width <= 0 || height <= 0 || window.width <= 0 || window.height <= 0) return
    val safePx = safeAreaAtRestPx(
        coveredPx = barsOverRootPx(bars, place), heldPx = currentWindowSafeAreaPx(),
        xOf(place), yOf(place), width, height, window.width, window.height,
    )
    takeSafeAreaOutsideLayout(safePx)
}

/** One commit at most, then `resize` and `safeArea`. */
private fun BakeNativeRootView.takeSafeAreaOutsideLayout(safePx: IntArray) {
    if (safePx.contentEquals(currentWindowSafeAreaPx())) return
    arrangeChrome {
        updateWindowSafeArea(safePx)
        if (fitsContent) return@arrangeChrome
        screenStack?.syncPageHeaders()
        layoutRootChildren(width, height)
        syncViewportForSize(width, height)
        viewportRequests.resize = true
        viewportRequests.safeArea = true
    }
}
