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
    var hasInsets = false
    val insets = BakeListInsets()
    var hasFlags = false
    var flags = 0
    var prependSeq = 0
    var delta = 0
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

    fun frame(l: Int, t: Int, r: Int, b: Int) {
        hasFrame = true
        left = l
        top = t
        right = r
        bottom = b
    }

    fun insets(topDp: Float, rightDp: Float, bottomDp: Float, leftDp: Float) {
        hasInsets = true
        insets.set(topDp, rightDp, bottomDp, leftDp)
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

    fun prepend(seq: Int, rows: Int) {
        if (seq <= 0 || rows <= 0) return
        prependSeq = seq
        delta = rows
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

    fun clear() {
        unbinds.clear()
        geometry = false
        hasFrame = false
        hasInsets = false
        hasFlags = false
        prependSeq = 0
        hasConfig = false
        hasOffset = false
        indexSeq = 0
        laidOut = false
        synced = false
    }
}

/** Swap before callbacks. Reentrant work goes into a clean buffer, even in a nested flush. */
internal class BakeListPendingState {
    var next = BakeListUpdates()
        private set
    var active: BakeListUpdates? = null
        private set
    private val spare = ArrayList<BakeListUpdates>()
    private var lastPrepend = 0
    private var lastIndex = 0

    fun acceptPrepend(seq: Int, delta: Int): Boolean {
        if (seq <= 0 || seq == lastPrepend || delta <= 0) return false
        lastPrepend = seq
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
