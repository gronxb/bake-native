package com.bakenative.examples.brownfield

/**
 * How far a shown action bar reaches over a view whose top is at `viewTop` in the window. The
 * bar sits below the status bar (`statusBarTop` px tall) and is `barHeight` px tall.
 *
 * A window that lays out behind the system bars (`setDecorFitsSystemWindows(false)`) still gets
 * its action bar placed below the status bar, but on Android 11 to 14 the framework puts the
 * content only one bar height down, so the status bar's height of the page sat under the bar
 * and took no taps. Where the framework places the content below the bar, this is 0.
 */
internal fun actionBarOverlap(showing: Boolean, statusBarTop: Int, barHeight: Int, viewTop: Int): Int =
    if (!showing) 0 else maxOf(0, statusBarTop + barHeight - viewTop)

/**
 * The [actionBarOverlap] the page can expect before its first layout, when the bar's height and
 * the page's place are not known yet. A shown bar that kept the status bar's inset from the page
 * (`insetsTop` below `statusBarTop`) puts the page one bar height down: the status bar's height of
 * it is covered. Padding the page by this before it lays out keeps its first viewport the one it
 * keeps, rather than one that shrinks after the first frame.
 */
internal fun expectedActionBarOverlap(showing: Boolean, statusBarTop: Int, insetsTop: Int): Int =
    if (!showing) 0 else maxOf(0, statusBarTop - insetsTop)

/**
 * Top padding [ExampleActivity]'s content container needs once laid out so it starts immediately
 * below whichever reaches lower in window coordinates: the system bar / cutout inset ([insetsTop])
 * or a shown action bar whose bottom edge in window coordinates is [barBottom].
 *
 * - On Android 11–14, `action_bar_container` starts below the status bar (`barTop = statusBarTop`),
 *   so `barBottom = statusBarTop + barHeight`.
 * - On Android 15+ edge-to-edge, `action_bar_container` starts at `y = 0` and already includes the
 *   status-bar height inside `barHeight` (`barTop = 0`, `barBottom = barHeight`).
 *
 * Measuring [barBottom] directly (`barTop + barHeight`) avoids adding `statusBarTop` twice.
 */
internal fun containerTopPadding(
    showing: Boolean,
    barBottom: Int,
    viewTop: Int,
    insetsTop: Int,
): Int {
    val obscuredBottom = if (showing) maxOf(insetsTop, barBottom) else insetsTop
    return maxOf(0, obscuredBottom - viewTop)
}

/**
 * Top padding [ExampleActivity]'s content container expects before its first layout, before
 * `viewTop` and `action_bar_container` bounds are measured.
 */
internal fun expectedContainerTopPadding(
    showing: Boolean,
    statusBarTop: Int,
    insetsTop: Int,
    sdkInt: Int,
): Int {
    if (!showing) return insetsTop
    if (sdkInt >= 35) return insetsTop
    return maxOf(insetsTop, expectedActionBarOverlap(showing = true, statusBarTop = statusBarTop, insetsTop = insetsTop))
}

/** The [top] padding a shown action bar needed, and the insets it was measured with. */
internal data class MeasuredTopPadding(val statusBarTop: Int, val insetsTop: Int, val top: Int)

/**
 * Top padding for the layout pass that is about to run: what the last pass with the same insets
 * measured, or the [expectedContainerTopPadding] when there was none (first layout, rotation).
 */
internal fun topPaddingBeforeLayout(
    barTakesSpace: Boolean,
    statusBarTop: Int,
    insetsTop: Int,
    sdkInt: Int,
    measured: MeasuredTopPadding?,
): Int =
    if (barTakesSpace && measured != null && measured.statusBarTop == statusBarTop && measured.insetsTop == insetsTop) {
        measured.top
    } else {
        expectedContainerTopPadding(barTakesSpace, statusBarTop, insetsTop, sdkInt)
    }
