package com.bakenative

import android.graphics.Color
import android.graphics.Typeface
import android.text.TextUtils
import android.util.TypedValue
import android.view.View
import android.widget.TextView
import kotlin.math.roundToInt

/**
 * The red panel over the page. It is in the root's overlay and not a child: it takes no touch, asks the
 * root for no layout, and the root's last child stays the container of an open Modal.
 */
internal class BakeUncaughtErrorPanel(private val root: BakeNativeRootView) {
    private val errors = BakeUncaughtErrors()
    private val gapPx = (BakeUncaughtErrors.GAP_DP * root.density).roundToInt()
    internal val view = TextView(root.context).apply {
        setTextSize(TypedValue.COMPLEX_UNIT_DIP, 12f)
        typeface = Typeface.MONOSPACE
        setTextColor(Color.WHITE)
        setBackgroundColor(Color.argb(240, 184, 28, 28))
        setPadding(gapPx, gapPx, gapPx, gapPx)
        textDirection = View.TEXT_DIRECTION_LTR
        ellipsize = TextUtils.TruncateAt.END
    }

    init {
        root.overlay.add(view)
    }

    fun add(message: String) {
        view.text = errors.add(message)
        place()
    }

    fun remove() = root.overlay.remove(view)

    /** An overlay lays out nothing by itself: the root calls this after each layout of its own. */
    fun place() {
        fun px(dp: Float) = (dp * root.density).roundToInt()
        val at = BakeUncaughtErrors.place(
            root.width, root.height, px(root.insetLeftDp), px(root.insetTopDp), px(root.insetRightDp), gapPx,
        )
        val lines = BakeUncaughtErrors.linesIn(at.maxHeight, gapPx, view.lineHeight)
        if (view.maxLines != lines) view.maxLines = lines
        view.measure(
            View.MeasureSpec.makeMeasureSpec(at.width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(at.maxHeight, View.MeasureSpec.AT_MOST),
        )
        view.layout(at.left, at.top, at.left + at.width, at.top + view.measuredHeight)
    }
}

/** On the main thread. While `bake dev` is connected, its own error screen shows the error. */
internal fun BakeNativeRootView.showUncaughtError(message: String) {
    if (!showsUncaughtErrors || devState.devClient != null) return
    val panel = uncaughtErrorPanel ?: BakeUncaughtErrorPanel(this).also { uncaughtErrorPanel = it }
    panel.add(message)
}
