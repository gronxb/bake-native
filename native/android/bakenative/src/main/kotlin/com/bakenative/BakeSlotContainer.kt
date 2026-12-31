package com.bakenative

import android.content.Context
import android.view.View
import android.widget.FrameLayout
import androidx.recyclerview.widget.RecyclerView

/**
 * Holds one row of a list. A list that is not in a window yet lays its rows out already, and Compose
 * throws when it is measured there. A row that is a view of the app gets its place now, and its own
 * pass measures it after the attach.
 */
internal class BakeSlotContainer(context: Context, private val passOf: (View) -> NativeViewPass?) :
    FrameLayout(context) {
    private fun waitingPass(): NativeViewPass? =
        if (isAttachedToWindow || childCount == 0) null else passOf(getChildAt(0))

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        if (waitingPass() == null) return super.onMeasure(widthMeasureSpec, heightMeasureSpec)
        setMeasuredDimension(getDefaultSize(0, widthMeasureSpec), getDefaultSize(0, heightMeasureSpec))
    }

    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        val pass = waitingPass() ?: return super.onLayout(changed, left, top, right, bottom)
        getChildAt(0).layout(0, 0, right - left, bottom - top)
        pass.run()
    }
}

internal class SlotViewHolder(
    val container: FrameLayout,
    override var slotIndex: Int,
    override var boundRow: Int,
    override var isBound: Boolean,
    override var boundAt: Int = 0,
) : RecyclerView.ViewHolder(container), BakeSlotOwner
