package com.bakenative

import java.lang.ref.WeakReference

/** The lists of a host, held weakly. Each frame on a page with a list walks them, so a walk makes no object. */
internal class BakeActiveLists {
    private val lists = ArrayList<WeakReference<BakeRecyclerList>>()

    /** Only for the walk that runs now: it would keep a removed list. */
    private val walked = ArrayList<BakeRecyclerList>()

    val size: Int get() = lists.size

    fun isEmpty(): Boolean = lists.isEmpty()

    fun add(list: BakeRecyclerList) {
        if (list.isActive) return
        list.isActive = true
        // Not every list comes to [remove]: a host can end with its views.
        lists.removeAll { it.get() == null }
        lists.add(WeakReference(list))
    }

    fun remove(list: BakeRecyclerList) {
        if (list.isActive) lists.removeAll { it.get() === list }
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
