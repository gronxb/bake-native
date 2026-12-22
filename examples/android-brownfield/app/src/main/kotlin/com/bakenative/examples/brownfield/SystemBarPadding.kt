package com.bakenative.examples.brownfield

import android.app.Activity
import android.os.Build
import android.view.View
import android.view.WindowInsets

/** `android.graphics.Insets` needs Android 10. */
internal data class BarInsets(val left: Int, val top: Int, val right: Int, val bottom: Int)

/** The system bars and the display cutout. */
internal fun barInsets(insets: WindowInsets): BarInsets {
    if (Build.VERSION.SDK_INT >= 30) {
        val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
        return BarInsets(bars.left, bars.top, bars.right, bars.bottom)
    }
    @Suppress("DEPRECATION")
    val cutout = insets.displayCutout
    @Suppress("DEPRECATION")
    return BarInsets(
        maxOf(insets.systemWindowInsetLeft, cutout?.safeInsetLeft ?: 0),
        maxOf(insets.systemWindowInsetTop, cutout?.safeInsetTop ?: 0),
        maxOf(insets.systemWindowInsetRight, cutout?.safeInsetRight ?: 0),
        maxOf(insets.systemWindowInsetBottom, cutout?.safeInsetBottom ?: 0),
    )
}

private fun withoutBars(insets: WindowInsets): WindowInsets =
    if (Build.VERSION.SDK_INT >= 30) {
        // Padding consumes the bars, but the child still needs window-relative IME insets.
        WindowInsets.Builder(insets)
            .setInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(), android.graphics.Insets.NONE)
            .build()
    } else {
        @Suppress("DEPRECATION")
        insets.consumeSystemWindowInsets()
    }

private fun statusBarTop(view: View, fallback: Int): Int =
    if (Build.VERSION.SDK_INT >= 30) {
        view.rootWindowInsets?.getInsets(WindowInsets.Type.statusBars())?.top ?: fallback
    } else {
        fallback
    }

/** Top of [view] in its window as laid out: an animation that moves it changes nothing. */
private fun laidOutTop(view: View): Int {
    var top = 0
    var cursor: View? = view
    while (cursor != null) {
        top += cursor.top
        cursor = cursor.parent as? View
    }
    return top
}

/**
 * Pads [container] so its content starts below the action bar and clear of the system bars.
 *
 * Hiding or showing the action bar changes the container's size once. Android animates the bar for
 * 250ms, keeps its space until it is gone, and then hands out the new insets in the layout pass that
 * takes the space back. So the padding follows whether the bar takes space ([View.GONE] or not):
 * `ActionBar.isShowing` is already false when the bar starts to leave, and still false when it starts
 * to come back.
 */
internal fun Activity.keepClearOfBars(container: View) {
    var insetsTop = 0
    var measured: MeasuredTopPadding? = null
    val barId = resources.getIdentifier("action_bar_container", "id", "android")
    fun barTakingSpace(): View? =
        (if (barId != 0) window.decorView.findViewById<View>(barId) else null)?.takeIf { it.visibility != View.GONE }

    // Insets come before layout, when the positions are still those of the old size.
    container.setOnApplyWindowInsetsListener { v, insets ->
        val bars = barInsets(insets)
        insetsTop = bars.top
        val status = statusBarTop(v, bars.top)
        val top = topPaddingBeforeLayout(barTakingSpace() != null, status, bars.top, Build.VERSION.SDK_INT, measured)
        v.setPadding(bars.left, top, bars.right, bars.bottom)
        withoutBars(insets)
    }
    // After a whole layout pass (the bar lays out after the page), measure where the bar ends. On
    // Android 15+ its container starts at y = 0 and already includes the status bar.
    container.viewTreeObserver.addOnGlobalLayoutListener {
        val bar = barTakingSpace()
        if (bar != null && bar.height == 0) return@addOnGlobalLayoutListener
        val top = containerTopPadding(
            showing = bar != null,
            barBottom = if (bar != null) laidOutTop(bar) + bar.height else 0,
            viewTop = laidOutTop(container),
            insetsTop = insetsTop,
        )
        if (bar != null) measured = MeasuredTopPadding(statusBarTop(container, insetsTop), insetsTop, top)
        if (top != container.paddingTop) {
            container.post {
                container.setPadding(container.paddingLeft, top, container.paddingRight, container.paddingBottom)
            }
        }
    }
}
