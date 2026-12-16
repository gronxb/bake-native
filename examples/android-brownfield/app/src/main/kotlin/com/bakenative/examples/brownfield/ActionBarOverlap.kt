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
