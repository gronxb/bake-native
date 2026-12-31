package com.bakenative.batch

import java.nio.ByteBuffer

/** The common view operations use the full Rust ID, independent of Android's reusable slots. */
internal interface BakeViewMutations {
    fun createView(view: Long, kind: HostNodeKind, customType: Int)
    fun releaseView(view: Long)
    fun insertChild(parent: Long, child: Long, index: Int)
    fun removeChild(parent: Long, child: Long)
    fun setFrame(view: Long, x: Float, y: Float, w: Float, h: Float)
    fun applyPaint(view: Long, visual: DecodedPaint)
    fun setTransform(view: Long, transform: DecodedTransform2D, ox: Float, oy: Float)
    fun setText(view: Long, runs: DecodedTextRuns)
    /** In dp. [unbroken] is that of [DecodedTextRuns] for the new width. The text itself stays as the last [setText] gave it. */
    fun setTextInsets(view: Long, top: Float, right: Float, bottom: Float, left: Float, unbroken: Boolean)
    fun setImage(view: Long, image: DecodedImage)
    fun setControl(view: Long, patch: DecodedControlPatch)
    fun setCustom(view: Long, type: Int, accent: Int, utf8: String, values: BatchFloats)
    fun setSticky(view: Long, sticky: DecodedStickyConstraint?)
    fun setScrollTo(view: Long, x: Float, y: Float, animated: Boolean)
    /** The height of the page in dp, with the bottom padding of the root. Comes only when it changed. */
    fun setPageHeight(view: Long, height: Float)
    fun setHandlers(view: Long, nodeId: Long, mask: Int)
    fun setScrollHandlers(view: Long, nodeId: Long, mask: Int, interval: Float, paging: Boolean, events: Boolean)
    fun setA11y(view: Long, a11y: DecodedA11y)
    /** [keyboard] is false when a layer gives the focus back that opened while the keyboard was closed. */
    fun setFocus(view: Long, focused: Boolean, keyboard: Boolean = true)
    /** The field has the focus, and the app calls `focus()` on it again while the keyboard is closed. */
    fun showKeyboard(view: Long)

    // ViewRef calls never enter the packed lanes or start a commit.
    fun setTransformDirect(view: Long, transform: DecodedTransform2D, ox: Float, oy: Float)
    fun setOpacityDirect(view: Long, opacity: Float)
}

internal interface BakeListAdapter {
    fun setListConfig(view: Long, config: DecodedListConfig)
    fun listScrollTo(view: Long, offset: Float, animated: Boolean)
}

internal interface BakeBatchSink : BakeViewMutations, BakeListAdapter

internal interface BakeViewRegistry : BakeViewMutations {
    val lists: BakeListAdapter
    fun commit(apply: () -> Unit)
}

internal class BakeCommitBatchApplier(private val registry: BakeViewRegistry) :
    BakeBatchSink, BakeViewMutations by registry, BakeListAdapter by registry.lists {

    private val decoder = BakeCommitBatchDecoder(this, registry)

    fun flushCommitBatch(
        buffer: ByteBuffer, ops: Int, ints: Int, floats: Int, ids: Int, base: Int, additions: Array<String>?,
    ) = decoder.decode(buffer, ops, ints, floats, ids, base, additions)
}
