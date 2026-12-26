package com.bakenative

import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.recyclerview.widget.RecyclerView
import androidx.recyclerview.widget.RecyclerView.LayoutParams

/** Gives RecyclerView its items: a container for each row on the screen, with the height of the row and its slot. */
internal class BakeListRowAdapter(
    private val pool: BakeListSlots<View, SlotViewHolder>,
    private val metrics: BakeListMetrics,
    private val frame: BakeListFrame,
    private val binder: BakeListBinder<View, SlotViewHolder>,
    private val emptyRows: BakeListEmptyRows,
    private val passOf: (View) -> NativeViewPass?,
) : RecyclerView.Adapter<SlotViewHolder>() {
    /** The height of a container before it has a row. */
    var estimatePx = frame.px(64f)

    override fun getItemCount(): Int = if (pool.items.isEmpty()) 0 else metrics.adapterCount

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): SlotViewHolder {
        val lp = if (frame.horizontal) {
            LayoutParams(estimatePx, LayoutParams.MATCH_PARENT)
        } else {
            LayoutParams(LayoutParams.MATCH_PARENT, estimatePx)
        }
        val container = BakeSlotContainer(parent.context, passOf).apply { layoutParams = lp }
        val holder = SlotViewHolder(container, slotIndex = -1, boundRow = -1, isBound = false)
        val slot = pool.free()
        if (slot >= 0) binder.give(slot, holder)
        return holder
    }

    override fun onBindViewHolder(holder: SlotViewHolder, position: Int) {
        val row = metrics.adapterPosToDataRow(position)
        if (row < 0) return
        resize(holder, metrics.rowExtentDp(row))
        if (!binder.bind(holder, row)) emptyRows.unbound()
    }

    override fun onViewRecycled(holder: SlotViewHolder) {
        super.onViewRecycled(holder)
        binder.recycled(holder)
    }

    fun resize(holder: SlotViewHolder, extentDp: Float) {
        val px = frame.rowPx(extentDp)
        val lp = holder.container.layoutParams ?: return
        if ((if (frame.horizontal) lp.width else lp.height) == px) return
        if (frame.horizontal) lp.width = px else lp.height = px
        holder.container.layoutParams = lp
    }

    /** Asks for a slot again for each row of [list] that is laid out without one. True when one still has none. */
    fun bindAgain(list: RecyclerView): Boolean {
        var waits = false
        for (i in 0 until list.childCount) {
            // A row that says its height at once lays the list out: the next look goes on.
            val holder = list.getChildViewHolder(list.getChildAt(i) ?: return true) as SlotViewHolder
            val row = metrics.adapterPosToDataRow(holder.bindingAdapterPosition)
            if (!holder.isBound && row >= 0 && !binder.bind(holder, row, again = true)) waits = true
        }
        return waits
    }
}

/** Shows [slotView] in the container of [holder], and in no other one. */
internal fun showInContainer(slotView: View, holder: SlotViewHolder) {
    (slotView.parent as? ViewGroup)?.removeView(slotView)
    val fill = FrameLayout.LayoutParams.MATCH_PARENT
    holder.container.addView(slotView, FrameLayout.LayoutParams(fill, fill))
}
