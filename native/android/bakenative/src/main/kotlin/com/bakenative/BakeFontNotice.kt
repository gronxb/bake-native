package com.bakenative

import java.util.concurrent.atomic.AtomicBoolean

/**
 * Tells the open pages that the app's fonts are others now. Several changes in a row are told once, after the last one,
 * and a change that leaves the fonts as they are is not told.
 */
internal class BakeFontNotice(private val post: (() -> Unit) -> Unit, private val tell: () -> Unit) {
    private val waiting = AtomicBoolean()

    /** On any thread. [post] runs its block later on the thread of the pages. */
    fun after(change: () -> Unit) {
        val before = BakeTextLines.fontGeneration
        change()
        if (BakeTextLines.fontGeneration == before || !waiting.compareAndSet(false, true)) return
        post {
            waiting.set(false)
            tell()
        }
    }
}
