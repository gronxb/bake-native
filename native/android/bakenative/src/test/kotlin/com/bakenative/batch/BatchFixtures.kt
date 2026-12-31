package com.bakenative.batch

import com.bakenative.BakeViewHost
import org.json.JSONArray

internal fun BakeViewHost.flushCommitBatch(
    ops: ByteArray, ints: IntArray, floats: FloatArray, strings: Array<String>,
) = flushCommitBatch(fixtureBuffer(ops, ints, floats, strings), ops.size, ints.size, floats.size, strings.size, 0, strings)

internal fun BakeCommitBatchApplier.flushCommitBatch(
    ops: ByteArray, ints: IntArray, floats: FloatArray, strings: Array<String>,
) = flushCommitBatch(fixtureBuffer(ops, ints, floats, strings), ops.size, ints.size, floats.size, strings.size, 0, strings)

/** Applies commit [index] of a file that the Rust tests of bake-host-android write and check. */
internal fun BakeViewHost.replayFixture(name: String, index: Int) {
    val resource = requireNotNull(BakeCommitBatchApplier::class.java.getResourceAsStream("/$name"))
    val batch = resource.bufferedReader().use { JSONArray(it.readText()).getJSONArray(index) }
    val ops = batch.getJSONArray(0)
    val ints = batch.getJSONArray(1)
    val floats = batch.getJSONArray(2)
    val strings = batch.getJSONArray(3)
    flushCommitBatch(
        ByteArray(ops.length()) { ops.getInt(it).toByte() },
        IntArray(ints.length()) { ints.getInt(it) },
        FloatArray(floats.length()) { floats.getDouble(it).toFloat() },
        Array(strings.length()) { strings.getString(it) },
    )
}
