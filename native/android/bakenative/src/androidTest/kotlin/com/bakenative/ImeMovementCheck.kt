package com.bakenative

/**
 * One line of what happened while the keyboard opened. [what] is an event of the library, or one of the others here. [window]
 * is the one that the test read, only for the log.
 */
internal data class ImeTime(val what: String, val px: Int, val at: Long, val window: String? = null) {
    override fun toString() = "ImeTime(what=$what, px=$px, at=$at${window?.let { ", window=$it" }.orEmpty()})"

    companion object {
        /** How far the keyboard covers the window from now on, as the test itself reads it from Android. */
        const val HEIGHT = "height"

        /** The visible part of the window has changed in another way, for example at the top. */
        const val FRAME = "frame"

        /** The test reads another window from now on, with its first height. That is no change of Android's. The check does not use it. */
        const val WINDOW = "window"

        /** The library asks the system for another layout. */
        const val QUESTION = "question"

        /** The visible end that the library read, when it is another one than before. The check does not use it. */
        const val LIBRARY = "library read"
    }
}

/**
 * What is wrong with one opening of the keyboard, or null. Android can give another height for a moment, 930 for 867 while the
 * status bar goes, and then the page is told of that too. [times] goes on until nothing has moved for a while. The rules:
 * - Each start has its end, and the last end has [right].
 * - Each movement needs a height of its own that Android gave since the end before it. So a height that comes and goes during
 *   its movement is one more movement, and one that stays longer than its movement is two.
 * - No end has a height that Android did not give, and no movement goes above all of them.
 * - A height that stays for [LONG_MS] is told.
 * - The library asks at most twice for each change.
 */
internal fun complaintAboutMovements(times: List<ImeTime>, right: Int): String? {
    val heights = times.filter { it.what == ImeTime.HEIGHT }
    val told = times.filter { it.what in EVENTS }
    val movements = told.filter { it.what != "move" }.chunked(2)
    if (heights.none { it.px > 0 }) return "the test itself saw no keyboard"
    if (movements.isEmpty() || movements.any { pair -> pair.map { it.what } != listOf("willShow", "didShow") }) return "the phases are ${movements.flatten().map { it.what }}"
    if (told.last() != movements.last().last() || told.last().px != right) return "the end is ${told.last()}, right is $right"
    val ends = movements.map { it.last().px }
    ends.firstOrNull { end -> heights.none { it.px == end } }?.let { return "Android never gave $it" }
    told.firstOrNull { it.px > heights.maxOf(ImeTime::px) }?.let { return "Android never gave as much as ${it.px}" }
    var used = -1
    var from = Long.MIN_VALUE
    for ((start, end) in movements) {
        used = heights.indices.firstOrNull { it > used && heights[it].px > 0 && heights[it].at in from..start.at + LATE_MS }
            ?: return "the movement at ${start.at} has no height of Android"
        // What comes while it runs belongs to this movement.
        from = end.at - LATE_MS
    }
    for ((height, next) in heights.zipWithNext()) {
        if (height.px > 0 && next.at - height.at >= LONG_MS && height.px !in ends) return "Android had ${height.px} for ${next.at - height.at} ms, and nobody told the page"
    }
    val questions = times.count { it.what == ImeTime.QUESTION }
    val changes = times.count { it.what == ImeTime.HEIGHT || it.what == ImeTime.FRAME }
    return "$questions questions for $changes changes".takeIf { questions > 2 * changes }
}

private val EVENTS = setOf("willShow", "move", "didShow", "willHide", "didHide")

/**
 * The test looks in each frame and layout, and the library asks a second time. Both can take a few frames. So a height that
 * comes in the last [LATE_MS] of a movement can also be the reason for the next one: a movement too many there is not found.
 */
private const val LATE_MS = 100L

/** A movement takes 160 ms, and on a slow emulator up to 300. */
private const val LONG_MS = 400L
