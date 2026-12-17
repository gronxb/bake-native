package bakenative.app.arrangement

import kotlin.math.max
import kotlin.math.min

internal data class Box(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    val width get() = right - left
    val height get() = bottom - top

    fun clip(other: Box): Box? {
        val clipped = Box(max(left, other.left), max(top, other.top), min(right, other.right), min(bottom, other.bottom))
        return clipped.takeIf { it.width > 0 && it.height > 0 }
    }
}

internal data class FoldBox(val box: Box, val vertical: Boolean, val separating: Boolean, val flat: Boolean) {
    // A crease can be zero pixels wide or high. It must have content on both sides.
    fun inside(area: Box): FoldBox? {
        if (vertical && (box.left <= area.left || box.right >= area.right)) return null
        if (!vertical && (box.top <= area.top || box.bottom >= area.bottom)) return null
        val clipped = if (vertical) box.copy(top = max(area.top, box.top), bottom = min(area.bottom, box.bottom))
            else box.copy(left = max(area.left, box.left), right = min(area.right, box.right))
        if ((if (vertical) clipped.height else clipped.width) <= 0) return null
        return copy(box = clipped)
    }
}

internal data class PaneBounds(val primary: Box, val secondary: Box?, val hingeSplit: Boolean)
internal data class ArrangementOptions(
    val overlay: Boolean, val axes: String, val edge: String, val policy: String,
    val gap: Int, val minSplit: Int, val rtl: Boolean
)

internal fun arrange(area: Box, folds: List<FoldBox>, options: ArrangementOptions): PaneBounds {
    val fold = folds.firstOrNull {
        (if (it.vertical) options.axes != "vertical" else options.axes != "horizontal") &&
            (options.policy == "alwaysAvoid" || (options.policy != "neverAvoid" && it.separating))
    }
    val horizontal = fold?.vertical ?: (options.axes == "horizontal" ||
        options.axes == "both" && area.width >= area.height)
    val span = if (horizontal) area.width else area.height
    if (area.width <= 0 || area.height <= 0 || span < 2) {
        return PaneBounds(area, if (options.overlay) area else null, false)
    }
    if (fold == null) {
        if (options.overlay) return PaneBounds(area, area, false)
        if (span < options.minSplit) return PaneBounds(area, null, false)
    }
    val band = fold?.box
    val start = if (horizontal) area.left else area.top
    val crease = if (band == null) start + span / 2 else if (horizontal) band.left else band.top
    val end = if (band == null) crease else if (horizontal) band.right else band.bottom
    val extra = if (band == null) 0 else max(0, options.gap - (end - crease))
    val before = max(start + 1, crease - extra / 2)
    val after = min(start + span - 1, end + (extra - extra / 2))
    val first = if (horizontal) area.copy(right = before) else area.copy(bottom = before)
    val last = if (horizontal) area.copy(left = after) else area.copy(top = after)
    val reverse = if (horizontal) (options.edge == "trailing") != options.rtl else options.edge == "bottom"
    return if (reverse) PaneBounds(last, first, fold != null) else PaneBounds(first, last, fold != null)
}
