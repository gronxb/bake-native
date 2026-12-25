package com.bakenative

import com.bakenative.batch.BakeBatchSink
import com.bakenative.batch.BakeCommitBatchDecoder
import com.bakenative.batch.DecodedPaint
import com.bakenative.batch.RecordingBatchSink
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.robolectric.RuntimeEnvironment

/** As many boxes as the page `text-spans-update` has. */
internal const val PLAIN_BOXES = 200

/**
 * A text with boxes that have a background, and no border and no rounded corner. An update gives each of them another
 * background, through the bytes the core sends for it. The file is the same on both sides of the comparison.
 */
internal class PlainInlineBoxes(borderPx: Int = 0) {
    var text = BakeText(RuntimeEnvironment.getApplication())
        private set
    private val batches = arrayOf(
        plainBoxes(PLAIN_BOXES, 0xFF0050A0.toInt(), borderPx),
        plainBoxes(PLAIN_BOXES, 0xFFF050A0.toInt(), borderPx),
    )
    private val recorder = RecordingBatchSink(mutableListOf())
    private val decoder = BakeCommitBatchDecoder(object : BakeBatchSink by recorder {
        override fun applyPaint(view: Long, visual: DecodedPaint) =
            text.applyInlinePaint(visual.inlineBoxes, visual.inlineFragments)
    })

    /** The next commit goes to a new view. The decoder stays, as in an app. */
    fun newText() {
        text = BakeText(RuntimeEnvironment.getApplication())
    }

    /** The commit of update `i`: decoded and kept by the view, not drawn. */
    fun commit(i: Int) {
        val batch = batches[i and 1]
        decoder.decode(batch, batch.limit(), 0, 0, 0, 0, null)
    }
}

/** The commit that gives view 7 `count` boxes in its text, as the core writes it. */
internal fun plainBoxes(count: Int, background: Int, borderPx: Int = 0): ByteBuffer {
    val size = 8 + 32 + count * 64
    val bytes = ByteBuffer.allocateDirect(size).order(ByteOrder.nativeOrder())
    bytes.put(0, 254.toByte()).putInt(4, size)
    // One OP_APPLY_PAINT (6) for view 7.
    bytes.putInt(12, 6).putLong(16, 7L).putInt(24, count).putFloat(32, 1f)
    val width = borderPx * 64
    for (i in 0 until count) {
        val at = 40 + i * 64
        bytes.putInt(at, 11).putInt(at + 4, (255 shl 8) or (if (borderPx > 0) 0xF0 else 0))
        bytes.putFloat(at + 16, (i % 10) * 20f).putFloat(at + 20, (i / 10) * 20f)
        bytes.putFloat(at + 24, 16f).putFloat(at + 28, 16f)
        bytes.putInt(at + 32, background).putInt(at + 36, if (borderPx > 0) 0xFF000000.toInt() else 0)
        bytes.putInt(at + 56, width or (width shl 16)).putInt(at + 60, width or (width shl 16))
    }
    return bytes
}
