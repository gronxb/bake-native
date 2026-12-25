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

internal fun BakeViewHost.setListInsets(view: View, topDp: Float, rightDp: Float, bottomDp: Float, leftDp: Float) {
    val list = view as? BakeRecyclerList ?: return
    if (deferListSync) {
        list.queueContentInsets(topDp, rightDp, bottomDp, leftDp)
        pendingListSyncs.add(list)
    } else {
        list.setContentInsets(topDp, rightDp, bottomDp, leftDp)
    }
}

internal fun BakeViewHost.setListConfigImpl(
    view: View,
    itemCount: Int,
    itemHeightDp: Float,
    horizontal: Boolean,
) {
    val list = view as? BakeRecyclerList ?: return
    activeLists.add(list)
    if (deferListSync) {
        list.queueListConfig(itemCount, itemHeightDp, horizontal)
        pendingListSyncs.add(list)
    } else {
        list.setListConfig(itemCount, itemHeightDp, horizontal)
    }
}

internal fun BakeViewHost.applyListPrependImpl(view: View, seq: Int, delta: Int) {
    val list = view as? BakeRecyclerList ?: return
    activeLists.add(list)
    if (deferListSync) {
        list.queuePrepend(seq, delta)
        pendingListSyncs.add(list)
    } else {
        list.applyPrepend(seq, delta)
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
            val anyMeasured = activeLists.measureEach { it.syncDynamicSlotMeasurements() }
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
