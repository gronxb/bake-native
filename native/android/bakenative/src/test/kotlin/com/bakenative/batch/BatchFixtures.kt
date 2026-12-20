package com.bakenative.batch

import com.bakenative.BakeViewHost

internal fun BakeViewHost.flushCommitBatch(
    ops: ByteArray, ints: IntArray, floats: FloatArray, strings: Array<String>,
) = flushCommitBatch(fixtureBuffer(ops, ints, floats, strings), ops.size, ints.size, floats.size, strings.size, 0, strings)

internal fun BakeCommitBatchApplier.flushCommitBatch(
    ops: ByteArray, ints: IntArray, floats: FloatArray, strings: Array<String>,
) = flushCommitBatch(fixtureBuffer(ops, ints, floats, strings), ops.size, ints.size, floats.size, strings.size, 0, strings)
