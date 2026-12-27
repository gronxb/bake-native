package com.bakenative

/** One coalesced commit. Invalid commands never overwrite an earlier valid command. */
internal class BakeListUpdates {
    val unbinds = ArrayList<Int>()
    var geometry = false
    var hasFrame = false
    var left = 0
    var top = 0
    var right = 0
    var bottom = 0
    var hasEdges = false
    val edges = BakeListEdges()
    var hasFlags = false
    var flags = 0
    var rows: BakeListRows? = null
    /** `from, until, ...`: these rows of the new data have another item. */
    var items: IntArray? = null
    var hasConfig = false
    var count = 0
    var extent = 0f
    var horizontal = false
    var hasOffset = false
    var x = 0f
    var y = 0f
    var animateOffset = false
    var indexSeq = 0
    var index = 0
    var animateIndex = false
    var laidOut = false
    var synced = false

    /** The heights of the slots are read with the other parts, and not before them. */
    var measures = false
    val hasOtherParts: Boolean get() = hasFrame || hasEdges || hasFlags || hasConfig

    fun frame(l: Int, t: Int, r: Int, b: Int) {
        hasFrame = true
        left = l
        top = t
        right = r
        bottom = b
    }

    fun edges(value: BakeListEdges) {
        hasEdges = true
        edges.set(value)
    }

    fun flags(value: Int) {
        hasFlags = true
        flags = value
    }

    fun config(items: Int, height: Float, across: Boolean) {
        hasConfig = true
        count = items
        extent = height
        horizontal = across
    }

    fun offset(xDp: Float, yDp: Float, animated: Boolean) {
        hasOffset = true
        x = xDp
        y = yDp
        animateOffset = animated
    }

    fun index(seq: Int, target: Int, animated: Boolean) {
        if (seq <= 0) return
        indexSeq = seq
        index = target
        animateIndex = animated
    }

    /** Rows can come between two changes of the items, and then the first one counts in other rows. */
    fun items(rows: IntArray) {
        items = if (items == null) rows else intArrayOf(0, Int.MAX_VALUE)
    }

    fun clear() {
        unbinds.clear()
        geometry = false
        hasFrame = false
        hasEdges = false
        hasFlags = false
        rows = null
        items = null
        hasConfig = false
        hasOffset = false
        indexSeq = 0
        laidOut = false
        synced = false
        measures = false
    }
}

/** Swap before callbacks. Reentrant work goes into a clean buffer, even in a nested flush. */
internal class BakeListPendingState {
    var next = BakeListUpdates()
        private set
    var active: BakeListUpdates? = null
        private set
    private val spare = ArrayList<BakeListUpdates>()
    var lastRows = 0
        private set
    private var lastIndex = 0
    private var lastQueuedIndex = 0

    /** The last wish wins: an index that still waits is gone. */
    fun queueOffset(xDp: Float, yDp: Float, animated: Boolean) {
        next.indexSeq = 0
        next.offset(xDp, yDp, animated)
    }

    /** A number that comes again counts for other rows. It is no new wish, so it only replaces an index that still waits. */
    fun queueIndex(seq: Int, target: Int, animated: Boolean) {
        if (seq <= 0 || seq == lastQueuedIndex && next.indexSeq != seq) return
        if (seq != lastQueuedIndex) next.hasOffset = false
        lastQueuedIndex = seq
        next.index(seq, target, animated)
    }

    fun isNewRows(seq: Int): Boolean = seq > 0 && seq != lastRows

    fun acceptRows(seq: Int): Boolean {
        if (!isNewRows(seq)) return false
        lastRows = seq
        return true
    }

    fun acceptIndex(seq: Int): Boolean {
        if (seq <= 0 || seq == lastIndex) return false
        lastIndex = seq
        return true
    }

    inline fun flush(apply: (BakeListUpdates) -> Unit) {
        val outer = active
        val batch = next
        next = if (spare.isEmpty()) BakeListUpdates() else spare.removeAt(spare.lastIndex)
        active = batch
        try {
            apply(batch)
        } finally {
            active = outer
            batch.clear()
            spare.add(batch)
        }
    }
}
