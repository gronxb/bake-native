package com.bakenative

/**
 * What the bytes may be at most. This is the only file that differs between the two sides of the comparison. On `main`
 * [MAIN_BYTES] is null, and the test prints its bytes. On the new side it has those printed bytes for each API level.
 */
internal class PlainInlineBoxBytes(
    /** A commit that gives each box another background. */
    val commit: Double,
    /** The same with its drawing. */
    val commitAndDrawing: Double,
    /** A drawing after which nothing changed. */
    val drawingAgain: Double,
    /** The first commit of the first text: each box is made twice, once for the decoder and once for the view. */
    val firstText: Double,
    /** The first commit of a later text: each box is made once, for the view. A row that scrolls into a `List` is one. */
    val laterText: Double,
    /** The mount of a list row with 3 boxes, less two plain views of Android (`aRowThatScrollsIn`). */
    val rowMount: Double,
)

/** Printed by the same tests on `main` f1c8ef630. The 56 B of a commit are Robolectric's, for the one `invalidate()` of the view. */
internal val MAIN_BYTES: Map<Int, PlainInlineBoxBytes>? = mapOf(
    28 to PlainInlineBoxBytes(
        commit = 56.0, commitAndDrawing = 210496.0, drawingAgain = 0.0,
        firstText = 47384.0, laterText = 22104.0, rowMount = 67832.0,
    ),
    34 to PlainInlineBoxBytes(
        commit = 56.0, commitAndDrawing = 212096.0, drawingAgain = 0.0,
        firstText = 47384.0, laterText = 22104.0, rowMount = 113784.0,
    ),
)

/** The bytes that the new side adds to one box object: 8 floats. The object has 96 B on `main` and 128 B with them. */
internal const val ADDED_TO_A_BOX = 32

/** How much more the mount of a row may take, fixed by the audit before the first run: 3 %. */
internal const val ROW_MOUNT_LIMIT = 1.03
