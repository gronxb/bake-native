package com.bakenative

/** Scratch bench: time spent in the parts of a batch, in ns. */
object BakeBench {
    /** 0: no clock. 1: the whole batch. 2: also each text and each paint. */
    @JvmField var mode = 0
    @JvmField var batch = 0L
    @JvmField var text = 0L
    @JvmField var paint = 0L
}
