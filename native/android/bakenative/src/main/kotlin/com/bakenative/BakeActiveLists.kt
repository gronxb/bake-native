package com.bakenative

import java.lang.ref.WeakReference

/** The lists of a host, held weakly. Each frame on a page with a list walks them, so a walk makes no object. */
internal class BakeActiveLists {
    private val lists = ArrayList<WeakReference<BakeRecyclerList>>()

    /** The copies of the walks that run now, an inner one behind the one outside of it. Empty after them: it would keep a removed list. */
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
     * removes lists. So this walks a copy, and every list that was there at the start has its turn. A commit of the
     * page walks them again inside this walk.
     */
    inline fun measureEach(measure: (BakeRecyclerList) -> Boolean): Boolean {
        var any = false
        val start = walked.size
        try {
            for (i in lists.indices) lists[i].get()?.let(walked::add)
            for (i in start until walked.size) if (measure(walked[i])) any = true
        } finally {
            while (walked.size > start) walked.removeAt(walked.lastIndex)
        }
        return any
    }
}
