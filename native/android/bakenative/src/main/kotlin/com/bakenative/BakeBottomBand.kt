package com.bakenative

/**
 * The part of the screen below the page that a bottom sheet carries its background through.
 *
 * A host that keeps its page above the navigation bar leaves a band between the page's bottom
 * edge and the screen's. The open popover's `::backdrop` is carried through that band
 * (`BakeDecorOuterScrimView`), and a top-layer box that sits on the page's bottom edge (a bottom
 * sheet) is carried through it too, as on iOS, where the page runs under the home indicator and
 * the sheet reaches the screen's bottom edge.
 *
 * All values are px in the decor view's coordinates: the page is `rootL..rootR` wide and ends at
 * `rootB`, the decor ends at `decorB`, and the overlay box is `l..r` wide and ends at `b`. Returns
 * the band `[left, top, right, bottom]` under the overlay, or `null` when the overlay does not
 * reach the page's bottom edge (within `slopPx`) or there is no band below the page.
 */
internal fun bottomBandBelow(
    rootL: Int,
    rootR: Int,
    rootB: Int,
    decorB: Int,
    l: Int,
    r: Int,
    b: Int,
    slopPx: Int = 1,
): IntArray? {
    if (decorB <= rootB) return null
    if (b < rootB - slopPx || b > rootB + slopPx) return null
    val left = maxOf(l, rootL)
    val right = minOf(r, rootR)
    if (right <= left) return null
    return intArrayOf(left, rootB, right, decorB)
}
