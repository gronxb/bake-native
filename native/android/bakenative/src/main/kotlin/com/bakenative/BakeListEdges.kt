package com.bakenative

/**
 * Padding and border of a list, dp, as the core resolved them. The rows lie inside the padding, and it scrolls with them.
 * The border stays around the scrollport. A list that scrolls [horizontal] starts at its left edge, any other one at the
 * top. The two sides beside the rows are those of the other axis.
 */
internal data class BakeListEdges(
    var paddingTop: Float = 0f,
    var paddingRight: Float = 0f,
    var paddingBottom: Float = 0f,
    var paddingLeft: Float = 0f,
    var borderTop: Float = 0f,
    var borderRight: Float = 0f,
    var borderBottom: Float = 0f,
    var borderLeft: Float = 0f,
) {
    fun paddingStart(horizontal: Boolean): Float = if (horizontal) paddingLeft else paddingTop

    fun paddingEnd(horizontal: Boolean): Float = if (horizontal) paddingRight else paddingBottom

    fun borderStart(horizontal: Boolean): Float = if (horizontal) borderLeft else borderTop

    fun borderEnd(horizontal: Boolean): Float = if (horizontal) borderRight else borderBottom

    fun borders(horizontal: Boolean): Float = borderStart(horizontal) + borderEnd(horizontal)

    /** From the outer edge of the box to the rows, and from the rows to the other edge. */
    fun beforeRows(horizontal: Boolean): Float = borderStart(horizontal) + paddingStart(horizontal)

    fun afterRows(horizontal: Boolean): Float = borderEnd(horizontal) + paddingEnd(horizontal)

    /** The one that a batch or a commit reads into is used again, so a list keeps the numbers and not the object. */
    fun set(other: BakeListEdges) {
        paddingTop = other.paddingTop
        paddingRight = other.paddingRight
        paddingBottom = other.paddingBottom
        paddingLeft = other.paddingLeft
        borderTop = other.borderTop
        borderRight = other.borderRight
        borderBottom = other.borderBottom
        borderLeft = other.borderLeft
    }
}
