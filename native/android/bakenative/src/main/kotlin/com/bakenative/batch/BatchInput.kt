package com.bakenative.batch

import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Same envelope as batch/direct.rs. No slice, duplicate or typed-buffer objects. */
internal class BatchInput {
    private var buffer: ByteBuffer? = null
    var prefix = 0
        private set
    val bytes get() = buffer!!
    private var intOffset = 0
    private var floatOffset = 0
    private var idOffset = 0
    private val table = ArrayList<String>()
    private var base = 0
    private var additions: Array<String>? = null
    var ops = 0
        private set
    var ints = 0
        private set
    var floats = 0
        private set
    var ids = 0
        private set

    val active get() = buffer != null

    fun bind(
        bytes: ByteBuffer, ops: Int, ints: Int, floats: Int, ids: Int, base: Int, additions: Array<String>?,
    ) {
        require(bytes.isDirect && ops >= 0 && ints >= 0 && floats >= 0 && ids >= 0)
        val aligned = (ops.toLong() + 3) and -4L
        require(aligned + 4L * (ints.toLong() + floats + ids) <= bytes.limit())
        require(base == 0 || base == table.size) { "Invalid string table base $base" }
        val count = additions?.size ?: 0
        require(count <= ids && (base == 0 || count <= MAX_STRINGS - base))
        this.ops = ops
        this.ints = ints
        this.floats = floats
        this.ids = ids
        intOffset = aligned.toInt()
        floatOffset = intOffset + 4 * ints
        idOffset = floatOffset + 4 * floats
        this.base = base
        this.additions = additions
        buffer = bytes.order(ByteOrder.nativeOrder())
        prefix = 0
        if (ops > 0 && tag(0) == 254) {
            require(ops >= 8)
            prefix = bytes.getInt(4)
            require(prefix in 8..ops && prefix % 4 == 0)
            this.ops -= prefix
        }
        for (index in 0 until ids) {
            val id = id(index)
            require(id >= 0 && id < base + count) { "Invalid string ID $id at $index" }
        }
    }

    fun tag(index: Int) = buffer!!.get(prefix + index).toInt() and 255
    fun int(index: Int) = buffer!!.getInt(intOffset + 4 * index)
    fun float(index: Int) = buffer!!.getFloat(floatOffset + 4 * index)
    private fun id(index: Int) = buffer!!.getInt(idOffset + 4 * index)
    fun string(index: Int): String {
        val id = id(index)
        return if (id < base) table[id] else additions!![id - base]
    }

    fun finish() {
        if (base == 0) table.clear()
        val delta = additions ?: return
        // An oversized commit is its own transient epoch.
        if (delta.size <= MAX_STRINGS) for (value in delta) table.add(value)
    }

    fun release() {
        // Rust may now replace or free the allocation.
        buffer = null
        additions = null
    }

    private companion object {
        const val MAX_STRINGS = 4096
    }
}

/** A synchronous borrow, including for custom payloads with no chart floats. */
internal class BatchFloats(private val input: BatchInput) {
    var start = 0
    var size = 0
    operator fun get(index: Int): Float {
        require(index in 0 until size)
        return input.float(start + index)
    }
}
