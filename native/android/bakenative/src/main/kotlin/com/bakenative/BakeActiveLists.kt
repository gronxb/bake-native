package com.bakenative

import java.lang.ref.WeakReference

/** The lists of a host, held weakly. Each frame on a page with a list walks them, so a walk makes no object. */
internal class BakeActiveLists {
    private val lists = ArrayList<WeakReference<BakeRecyclerList>>()

    /** Only for the walk that runs now: it would keep a removed list. */
    private val walked = ArrayList<BakeRecyclerList>()

    fun isEmpty(): Boolean = lists.isEmpty()

    fun add(list: BakeRecyclerList) {
        if (!list.isActive) lists.add(WeakReference(list))
        list.isActive = true
    }

    fun remove(list: BakeRecyclerList) {
        if (list.isActive) lists.removeAll { it.get().let { left -> left == null || left === list } }
        list.isActive = false
    }

    /**
     * Whether [measure] is true for any of them; it runs for each. It can bind rows and call the page, which adds and
     * removes lists. So this walks a copy, and every list that was there at the start has its turn.
     */
    inline fun measureEach(measure: (BakeRecyclerList) -> Boolean): Boolean {
        var any = false
        try {
            for (i in lists.indices) lists[i].get()?.let(walked::add)
            for (i in walked.indices) if (measure(walked[i])) any = true
        } finally {
            walked.clear()
        }
        return any
    }
}
