package com.bakenative

import android.view.View
import android.view.Window

/**
 * The last question of [ImeQuestion]: one more layout of the window with the page, which belongs to the host. It is posted,
 * so it never comes from inside a layout, and there is at most one on its way. It is not sent when the question has
 * gone by then, for example with the page. The window gets the attributes it has, see [ImeBelow30State.layOutAgain].
 */
internal class BakeImeHostLayout(private val root: BakeNativeRootView) : Runnable {
    fun ask(decor: View) = root.imeState.below30.post(decor, this)

    override fun run() {
        val state = root.imeState.below30
        val question = state.question
        val decor = question.window as? View ?: return
        if (!question.isPending || !question.isLast) return
        if (root.mayLayOutHost(decor)) {
            // A window that has just gone has no keyboard to tell of.
            if (!state.layOutAgain(decor)) question.close()
        } else {
            // Then what the two windows say has to do.
            root.reportImeBelow30(laidOut = null)
        }
    }
}

/** Only a window that is still there, and whose attributes are the ones that its owner has. */
internal fun BakeNativeRootView.mayLayOutHost(decor: View): Boolean {
    val activity = hostActivity() ?: return false
    if (activity.isFinishing || !decor.isAttachedToWindow) return false
    val window = activity.window.takeIfShows(decor) ?: modalState.dialog?.window.takeIfShows(decor)
        ?: sheetState.dialog?.window.takeIfShows(decor) ?: return false
    return decor.layoutParams === window.attributes
}

private fun Window?.takeIfShows(decor: View): Window? = this?.takeIf { it.peekDecorView() === decor }
