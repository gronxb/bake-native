package com.bakenative

/**
 * The text a piece is drawn from: its part from [start] to [end], shaped as a part of all of [text]. A letter of a
 * joined script takes its form from the letters beside it, also when those have another color or are on another line.
 */
internal class PieceText(val text: String, val start: Int, val end: Int)

/**
 * The text of [piece] and the units around it that the core says shape its letters. Both can reach into the runs beside
 * its own. Null when the runs do not have them.
 */
internal fun pieceText(runs: List<BakeInlineRun>, piece: BakeInlineTextFragment, sign: String): PieceText? {
    val own = runs[piece.runIndex].text
    val before = piece.joinedBefore
    val after = piece.joinedAfter
    if (piece.isEllipsis || before == 0 && after == 0 && piece.utf16End <= own.length) {
        val text = sliceInlineFragmentText(own, piece.utf16Start, piece.utf16End, piece.isEllipsis, sign)
        return if (text.isEmpty()) null else PieceText(text, 0, text.length)
    }
    val length = piece.utf16End - piece.utf16Start
    if (piece.utf16Start < 0 || length <= 0) return null
    var run = piece.runIndex
    var from = piece.utf16Start - before
    while (from < 0) {
        if (run == 0) return null
        from += runs[--run].text.length
    }
    val all = before + length + after
    val text = StringBuilder(all)
    while (text.length < all) {
        val next = runs.getOrNull(run++)?.text ?: return null
        if (from > next.length) return null
        text.append(next, from, minOf(next.length, from + all - text.length))
        from = 0
    }
    return PieceText(text.toString(), before, before + length)
}
