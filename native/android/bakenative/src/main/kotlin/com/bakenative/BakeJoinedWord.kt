package com.bakenative

/**
 * The text a piece is drawn from: its part from [start] to [end], shaped as a part of all of [text]. A letter of a
 * joined script takes its form from the letters beside it, also when those have another color or are on another line.
 */
internal class PieceText(val text: String, val start: Int, val end: Int)

/** The first of the runs that are one text with run [index]: the core marks each run that joins the one before it. */
private fun firstJoined(runs: List<BakeInlineRun>, index: Int): Int {
    var first = index
    while (first > 0 && runs[first].joinsPrevious) first--
    return first
}

/**
 * The text of [piece]. It can end in a run that joins its own one: a mark, or the second letter of a ligature, is
 * drawn with the letter before it. Null when the runs do not have the piece.
 */
internal fun pieceText(runs: List<BakeInlineRun>, piece: BakeInlineTextFragment, sign: String): PieceText? {
    val index = piece.runIndex
    val first = firstJoined(runs, index)
    if (piece.isEllipsis || first == index && runs.getOrNull(index + 1)?.joinsPrevious != true) {
        val own = sliceInlineFragmentText(runs[index].text, piece.utf16Start, piece.utf16End, piece.isEllipsis, sign)
        return if (own.isEmpty()) null else PieceText(own, 0, own.length)
    }
    if (piece.utf16Start < 0 || piece.utf16End <= piece.utf16Start) return null
    var before = 0
    val word = StringBuilder()
    var i = first
    while (i < runs.size && (i == first || runs[i].joinsPrevious)) {
        if (i == index) before = word.length
        word.append(runs[i].text)
        i++
    }
    if (before + piece.utf16End > word.length) return null
    return PieceText(word.toString(), before + piece.utf16Start, before + piece.utf16End)
}
