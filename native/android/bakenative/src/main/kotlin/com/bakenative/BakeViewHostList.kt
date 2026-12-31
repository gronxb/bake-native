package com.bakenative

import android.view.View

internal fun BakeViewHost.setListFlags(view: View, flags: Int) {
    val list = view as? BakeRecyclerList ?: return
    activeLists.add(list)
    if (deferListSync) {
        list.queueListFlags(flags)
        pendingListSyncs.add(list)
    } else {
        list.setListFlags(flags)
    }
}

internal fun BakeViewHost.setListConfigImpl(
    view: View,
    itemCount: Int,
    itemHeightDp: Float,
    horizontal: Boolean,
    columnGapDp: Float = 0f,
    rowGapDp: Float = 0f,
) {
    val list = view as? BakeRecyclerList ?: return
    activeLists.add(list)
    if (deferListSync) {
        list.queueListConfig(itemCount, itemHeightDp, horizontal, columnGapDp, rowGapDp)
        pendingListSyncs.add(list)
    } else {
        list.setListConfigInternal(itemCount, itemHeightDp, horizontal, columnGapDp, rowGapDp)
    }
}

internal fun BakeViewHost.applyListRowsImpl(view: View, rows: BakeListRows) {
    val list = view as? BakeRecyclerList ?: return
    activeLists.add(list)
    if (deferListSync) {
        list.queueRows(rows)
        pendingListSyncs.add(list)
    } else {
        list.applyRows(rows)
    }
}

internal fun BakeViewHost.applyListFullWidthRowsImpl(view: View, rows: IntArray) {
    val list = view as? BakeRecyclerList ?: return
    activeLists.add(list)
    if (deferListSync) {
        list.queueFullWidthRows(rows)
        pendingListSyncs.add(list)
    } else {
        list.applyFullWidthRows(rows)
    }
}

internal fun BakeViewHost.applyListItemsImpl(view: View, rows: IntArray) {
    val list = view as? BakeRecyclerList ?: return
    activeLists.add(list)
    if (deferListSync) {
        list.queueItems(rows)
        pendingListSyncs.add(list)
    } else {
        list.applyItems(rows)
    }
}

internal fun BakeViewHost.applyListScrollToIndexImpl(
    view: View,
    seq: Int,
    index: Int,
    animated: Boolean,
) {
    val list = view as? BakeRecyclerList ?: return
    activeLists.add(list)
    if (deferListSync) {
        list.queueScrollToIndex(seq, index, animated)
        pendingListSyncs.add(list)
    } else {
        list.applyScrollToIndex(seq, index, animated)
    }
}

internal fun BakeViewHost.flushPendingListUpdates() {
    if (deferListSync || flushingListUpdates) return
    flushingListUpdates = true
    try {
        var pass = 0
        while (pass < 8) {
            pass++
            val anyMeasured = activeLists.measureEach {
                if (pass == 1) it.beginTurn()
                it.syncDynamicSlotMeasurements()
            }
            if (pendingListSyncs.isEmpty()) {
                if (!anyMeasured || pass >= 2) break
                continue
            }
            val batch = ArrayList(pendingListSyncs)
            pendingListSyncs.clear()
            for (list in batch) {
                list.flushPendingUpdates()
            }
            if (pendingListSyncs.isEmpty()) {
                val postMeasured = activeLists.measureEach {
                    if (it.hasBindHandler()) it.syncDynamicSlotMeasurements() else it.syncInitialSlotMeasurementsIfNeeded()
                }
                if (!postMeasured && pendingListSyncs.isEmpty()) break
            }
        }
    } finally {
        flushingListUpdates = false
    }
}

internal fun BakeViewHost.setScrollToImpl(view: View, xDp: Float, yDp: Float, animated: Boolean) {
    when (view) {
        is BakeScroll -> view.scrollToDp(xDp, yDp, animated)
        is BakeRecyclerList -> {
            activeLists.add(view)
            if (deferListSync) {
                view.queueScrollTo(xDp, yDp, animated)
                pendingListSyncs.add(view)
            } else {
                view.scrollToDp(xDp, yDp, animated)
            }
        }
    }
}
